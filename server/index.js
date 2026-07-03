// Load env from server/.env (before anything reads process.env). Robust to cwd.
require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const { diffLines } = require('diff');
const store = require('./store');
const sf = require('./sf');
const cli = require('./cli');
const snapshots = require('./snapshots');
const ai = require('./ai');
const recorder = require('./recorder');
const scheduler = require('./scheduler');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ limit: '5mb' }));

// Small wrapper so async route handlers forward errors to the error middleware.
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Map a request to a friendly activity-log entry (or null to skip). Used by the
// session recorder below.
function describeActivity(req, res) {
  const ok = res.statusCode < 400;
  const b = req.body || {};
  const p = req.path;
  const n = (a) => (Array.isArray(a) ? a.length : 0);
  const table = [
    [/\/api\/compare$/, () => ({ category: 'Compare', action: `Compared ${b.type} · ${b.fullName}` })],
    [/\/api\/compare-bulk$/, () => ({ category: 'Compare', action: `Matrix: ${b.type} (${n(b.fullNames)} components)` })],
    [/\/api\/drift$/, () => ({ category: 'Compare', action: `Drift scan (${n(b.types)} types)` })],
    [/\/api\/compare-users$/, () => ({ category: 'Compare', action: `Compared ${n(b.userIds)} users` })],
    [/\/api\/deploy$/, () => ({ category: 'Clone', action: `Cloned ${b.type} ${b.fullName}`, write: true })],
    [/\/api\/deploy-bulk$/, () => ({ category: 'Clone', action: `Cloned ${n(b.fullNames)} ${b.type}`, write: true })],
    [/\/api\/delete$/, () => ({ category: 'Delete', action: `Deleted ${n(b.fullNames)} ${b.type}`, write: true })],
    [/\/api\/bulk\/fields$/, () => ({ category: 'Create', action: `Created ${n(b.fields)} fields on ${b.object}`, write: true })],
    [/\/api\/bulk\/object$/, () => ({ category: 'Create', action: `Created object ${b.name}`, write: true })],
    [/\/api\/schema\/deploy$/, () => ({ category: 'Create', action: `Deployed schema (${n(b.objects)} objects)`, write: true })],
    [/\/api\/package\/deploy$/, () => ({
      category: 'Deploy',
      action: `Package ${b.checkOnly ? 'validate' : 'deploy'} ${n(b.members)} components → target`,
      write: !b.checkOnly,
    })],
    [/\/api\/schedules$/, () => ({ category: 'Automation', action: `Created ${b.type} job (${n(b.metadataTypes)} types)` })],
    [/\/api\/update\/fields$/, () => ({ category: 'Update', action: `Updated ${n(b.updates)} fields`, write: true })],
    [/\/api\/update\/validation-rule$/, () => ({ category: 'Update', action: `Validation rule ${b.object}.${b.name}`, write: true })],
    [/\/api\/update\/listview-columns$/, () => ({ category: 'Update', action: `List view columns (${(b.views || []).join(', ')})`, write: true })],
    [/\/api\/update\/record-type$/, () => ({ category: 'Update', action: `Record type ${b.fullName}`, write: true })],
    [/\/api\/update\/report-type-columns$/, () => ({ category: 'Update', action: `Report type ${b.reportType}`, write: true })],
    [/\/api\/update\/workflow$/, () => ({ category: 'Update', action: `Workflow ${b.fullName} (${b.active ? 'active' : 'inactive'})`, write: true })],
    [/\/api\/update\/field-permissions$/, () => ({ category: 'Security', action: `FLS ${b.object}.${b.field} → ${n(b.parentIds)} parents`, write: true })],
    [/\/api\/update\/field-permissions-bulk$/, () => ({ category: 'Security', action: `Bulk FLS ${b.object} · ${n(b.fields)} fields → ${n(b.parentIds)} parents`, write: true })],
    [/\/api\/clone\/field$/, () => ({ category: 'Clone', action: `Field ${b.sourceFullName} → ${b.newName}`, write: true })],
    [/\/api\/clone\/object$/, () => ({ category: 'Clone', action: `Object ${b.sourceObj} → ${b.newName}`, write: true })],
    [/\/api\/convert\/profile-to-permset$/, () => ({ category: 'Security', action: `Profile ${b.profileName} → perm set ${b.newName}`, write: true })],
    [/\/api\/convert\/permset-to-profile$/, () => ({ category: 'Security', action: `Perm set ${b.permSetName} → profile ${b.profileName}`, write: true })],
    [/\/api\/convert-leads$/, () => ({ category: 'Data', action: `Converted ${n(b.leadIds)} leads`, write: true })],
    [/\/api\/copy-custom-setting$/, () => ({ category: 'Data', action: `Copied custom setting data: ${b.name}`, write: true })],
    [/\/api\/snapshots$/, () => ({ category: 'Snapshot', action: `Captured ${b.type} snapshot` })],
    [/\/api\/orgs\/from-cli$/, () => ({ category: 'Org', action: `Added CLI org ${b.username || ''}` })],
    [/\/api\/orgs$/, () => ({ category: 'Org', action: `Added org ${b.label || b.instanceUrl || ''}` })],
    [/\/api\/export$/, () => ({ category: 'Export', action: `Exported ${n(b.fullNames)} ${b.type}` })],
    [/\/api\/ai\/document\/apply$/, () => ({ category: 'AI', action: `Documented ${n(b.items)} fields on ${b.object}`, write: true })],
    [/\/api\/ai\/(explain-diff|deploy-risk|schema|chat|health-insights|deployment-plan|soql|document)$/, (m) => ({ category: 'AI', action: `AI ${m[1].replace(/-/g, ' ')}` })],
  ];
  for (const [re, fn] of table) {
    const m = p.match(re);
    if (m) {
      const e = fn(m);
      return { ...e, ok, write: !!e.write };
    }
  }
  if (req.method === 'DELETE' && /\/api\/orgs\//.test(p)) return { category: 'Org', action: 'Removed org', ok, write: true };
  if (req.method === 'DELETE' && /\/api\/snapshots\//.test(p)) return { category: 'Snapshot', action: 'Deleted snapshot', ok, write: true };
  return null;
}

// Record meaningful (non-GET) activity when the recorder is on.
app.use((req, res, next) => {
  if (recorder.isRecording() && req.method !== 'GET' && !req.path.startsWith('/api/recorder')) {
    res.on('finish', () => {
      const entry = describeActivity(req, res);
      if (entry) recorder.record(entry);
    });
  }
  next();
});

app.get('/api/recorder/status', (req, res) => res.json(recorder.status()));
app.post('/api/recorder/start', (req, res) => res.json(recorder.start()));
app.post('/api/recorder/stop', (req, res) => res.json(recorder.stop()));

function sfError(err) {
  // jsforce errors carry useful fields; surface the most helpful message.
  return err?.message || err?.errorCode || String(err);
}

const hash = (content) => crypto.createHash('sha1').update(content || '').digest('hex');

/** Line-level diff stats of `content` relative to `baseContent`. */
function diffStats(baseContent, content) {
  let added = 0;
  let removed = 0;
  for (const part of diffLines(baseContent || '', content || '')) {
    if (part.added) added += part.count;
    else if (part.removed) removed += part.count;
  }
  return { added, removed, identical: added === 0 && removed === 0 };
}

// --- Org management -------------------------------------------------------

app.get('/api/orgs', (req, res) => {
  res.json({ orgs: store.listOrgs() });
});

app.post(
  '/api/orgs',
  wrap(async (req, res) => {
    const { label, instanceUrl, sessionId, apiVersion } = req.body || {};
    if (!instanceUrl || !sessionId) {
      return res.status(400).json({ error: 'instanceUrl and sessionId are required' });
    }
    const org = store.addOrg({ label, instanceUrl, sessionId, apiVersion });
    try {
      const identity = await sf.verifyOrg(org);
      res.status(201).json({ org: store.publicView(org), identity });
    } catch (err) {
      store.removeOrg(org.id);
      res.status(401).json({ error: `Could not connect: ${sfError(err)}` });
    }
  })
);

// Orgs already authorized in the local Salesforce CLI.
app.get(
  '/api/cli-orgs',
  wrap(async (req, res) => {
    res.json({ orgs: await cli.listCliOrgs() });
  })
);

// Import a CLI org: grab a fresh token and register it (token auto-refreshes).
app.post(
  '/api/orgs/from-cli',
  wrap(async (req, res) => {
    const { username, label } = req.body || {};
    if (!username) return res.status(400).json({ error: 'username is required' });
    let auth;
    try {
      auth = await cli.getCliAuth(username);
    } catch (err) {
      return res.status(401).json({ error: sfError(err) });
    }
    const org = store.addOrg({
      label: label || username,
      instanceUrl: auth.instanceUrl,
      sessionId: auth.accessToken,
      source: 'cli',
      cliUsername: username,
    });
    try {
      const identity = await sf.verifyOrg(org);
      res.status(201).json({ org: store.publicView(org), identity });
    } catch (err) {
      store.removeOrg(org.id);
      res.status(401).json({ error: `Could not connect: ${sfError(err)}` });
    }
  })
);

app.delete('/api/orgs/:id', (req, res) => {
  store.removeOrg(req.params.id);
  res.json({ orgs: store.listOrgs() });
});

app.put('/api/orgs/:id/base', (req, res) => {
  if (!store.setBaseOrg(req.params.id)) {
    return res.status(404).json({ error: 'Org not found' });
  }
  res.json({ orgs: store.listOrgs() });
});

// Build a frontdoor login URL so the user can open the org in their browser.
app.get(
  '/api/orgs/:id/open-url',
  wrap(async (req, res) => {
    const org = store.getOrg(req.params.id);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    let { instanceUrl, sessionId } = org;
    // CLI orgs: fetch a fresh token so the link doesn't fail on an expired one.
    if (org.source === 'cli' && org.cliUsername) {
      try {
        const auth = await cli.getCliAuth(org.cliUsername);
        instanceUrl = auth.instanceUrl;
        sessionId = auth.accessToken;
        org.instanceUrl = instanceUrl;
        org.sessionId = sessionId;
      } catch (err) {
        return res.status(400).json({ error: `Could not get a token from the CLI: ${sfError(err)}` });
      }
    }
    if (!sessionId) return res.status(400).json({ error: 'No session available for this org' });
    res.json({ url: `${instanceUrl}/secur/frontdoor.jsp?sid=${encodeURIComponent(sessionId)}` });
  })
);

// --- Metadata discovery (base org by default, or a specific orgId) ---------

// Resolve the org to use: an explicit orgId, else the base org.
function resolveOrg(req) {
  return req.query.orgId ? store.getOrg(req.query.orgId) : store.getBaseOrg();
}

app.get(
  '/api/metadata-types',
  wrap(async (req, res) => {
    const org = resolveOrg(req);
    if (!org) return res.status(400).json({ error: 'No org available (add/select a base org)' });
    res.json({ types: await sf.describeTypes(org) });
  })
);

app.get(
  '/api/components',
  wrap(async (req, res) => {
    const org = resolveOrg(req);
    if (!org) return res.status(400).json({ error: 'No org available (add/select a base org)' });
    const { type } = req.query;
    if (!type) return res.status(400).json({ error: 'type query param is required' });
    res.json({ components: await sf.listComponents(org, type) });
  })
);

// --- Comparison -----------------------------------------------------------

app.post(
  '/api/compare',
  wrap(async (req, res) => {
    const { type, fullName } = req.body || {};
    if (!type || !fullName) {
      return res.status(400).json({ error: 'type and fullName are required' });
    }
    const orgs = store.listOrgs();
    if (orgs.length === 0) return res.status(400).json({ error: 'No orgs configured' });

    const results = await Promise.all(
      orgs.map(async (pub) => {
        const org = store.getOrg(pub.id);
        try {
          const fetched = await sf.fetchComponent(org, type, fullName);
          return {
            orgId: org.id,
            label: org.label,
            isBase: org.isBase,
            present: fetched.present,
            content: fetched.content,
            format: fetched.format,
            error: null,
          };
        } catch (err) {
          return {
            orgId: org.id,
            label: org.label,
            isBase: org.isBase,
            present: false,
            content: '',
            format: null,
            error: sfError(err),
          };
        }
      })
    );

    // Annotate each org with how it differs from the base org.
    const base = results.find((r) => r.isBase);
    for (const r of results) {
      if (r.error) {
        r.stats = null;
      } else if (base && base.present && r.present) {
        r.stats = diffStats(base.content, r.content);
      } else {
        // One side is missing — not a line diff, just a presence mismatch.
        r.stats = { identical: false, added: null, removed: null };
      }
    }

    res.json({ type, fullName, results });
  })
);

// Compare every component of a type across orgs at once. Returns a matrix of
// presence/identical flags (not full content) so a release audit stays light.
app.post(
  '/api/compare-bulk',
  wrap(async (req, res) => {
    const { type, fullNames } = req.body || {};
    if (!type || !Array.isArray(fullNames) || fullNames.length === 0) {
      return res.status(400).json({ error: 'type and a non-empty fullNames array are required' });
    }
    const orgs = store.listOrgs();
    if (orgs.length === 0) return res.status(400).json({ error: 'No orgs configured' });

    // Fetch all components from each org (one entry per org, with batching).
    const perOrg = await Promise.all(
      orgs.map(async (pub) => {
        const org = store.getOrg(pub.id);
        try {
          return { org, map: await sf.fetchMany(org, type, fullNames), error: null };
        } catch (err) {
          return { org, map: null, error: sfError(err) };
        }
      })
    );

    const baseEntry = perOrg.find((p) => p.org.isBase);

    const components = fullNames.map((fullName) => {
      const baseCell = baseEntry && !baseEntry.error ? baseEntry.map.get(fullName) : null;
      const baseHash = baseCell && baseCell.present ? hash(baseCell.content) : null;

      const cells = perOrg.map((p) => {
        if (p.error) {
          return { orgId: p.org.id, present: false, identical: false, error: p.error };
        }
        const cell = p.map.get(fullName);
        const present = !!(cell && cell.present);
        const identical = present && baseHash !== null && hash(cell.content) === baseHash;
        return { orgId: p.org.id, present, identical, error: null };
      });

      return { fullName, cells };
    });

    res.json({
      type,
      orgs: orgs.map((o) => ({ orgId: o.id, label: o.label, isBase: o.isBase })),
      components,
    });
  })
);

// Scan several metadata types at once and summarize how each org drifts from
// the base org (identical / differ / missing-from-target / extra-in-target).
app.post(
  '/api/drift',
  wrap(async (req, res) => {
    const { types } = req.body || {};
    if (!Array.isArray(types) || types.length === 0) {
      return res.status(400).json({ error: 'a non-empty types array is required' });
    }
    const pub = store.listOrgs();
    if (pub.length === 0) return res.status(400).json({ error: 'No orgs configured' });
    const orgs = pub.map((p) => store.getOrg(p.id));

    const typeResults = [];
    for (const type of types) {
      // List components in every org (union catches both missing and extra).
      const listed = await Promise.all(
        orgs.map(async (org) => {
          try {
            return { org, names: await sf.listComponents(org, type), error: null };
          } catch (err) {
            return { org, names: [], error: sfError(err) };
          }
        })
      );
      const union = [...new Set(listed.flatMap((l) => l.names))].sort();

      // Fetch every component from every org.
      const fetched = await Promise.all(
        orgs.map(async (org, i) => {
          if (listed[i].error) return { org, map: null, error: listed[i].error };
          if (union.length === 0) return { org, map: new Map(), error: null };
          try {
            return { org, map: await sf.fetchMany(org, type, union), error: null };
          } catch (err) {
            return { org, map: null, error: sfError(err) };
          }
        })
      );

      const baseFetch = fetched.find((f) => f.org.isBase);
      const baseMap = baseFetch && !baseFetch.error ? baseFetch.map : new Map();

      const orgsSummary = fetched.map((f) => {
        if (f.error) return { orgId: f.org.id, error: f.error };
        let identical = 0;
        let differ = 0;
        let missing = 0;
        let extra = 0;
        for (const name of union) {
          const baseCell = baseMap.get(name);
          const basePresent = !!(baseCell && baseCell.present);
          const cell = f.map.get(name);
          const present = !!(cell && cell.present);
          if (f.org.isBase) {
            if (present) identical += 1; // baseline
          } else if (basePresent && !present) {
            missing += 1;
          } else if (!basePresent && present) {
            extra += 1;
          } else if (basePresent && present) {
            if (hash(baseCell.content) === hash(cell.content)) identical += 1;
            else differ += 1;
          }
        }
        return { orgId: f.org.id, identical, differ, missing, extra, error: null };
      });

      typeResults.push({ type, total: union.length, orgs: orgsSummary });
    }

    res.json({
      orgs: pub.map((o) => ({ orgId: o.id, label: o.label, isBase: o.isBase })),
      types: typeResults,
    });
  })
);

// --- Inventory / data dictionary ------------------------------------------

app.get(
  '/api/inventory/objects',
  wrap(async (req, res) => {
    const org = store.getOrg(req.query.orgId);
    if (!org) return res.status(400).json({ error: 'orgId is required and must be a known org' });
    res.json({ objects: await sf.describeObjects(org) });
  })
);

app.get(
  '/api/inventory/fields',
  wrap(async (req, res) => {
    const org = store.getOrg(req.query.orgId);
    if (!org) return res.status(400).json({ error: 'orgId is required and must be a known org' });
    if (!req.query.object) return res.status(400).json({ error: 'object is required' });
    res.json({ fields: await sf.describeObjectFields(org, req.query.object) });
  })
);

app.get(
  '/api/where-used',
  wrap(async (req, res) => {
    const org = store.getOrg(req.query.orgId);
    if (!org) return res.status(400).json({ error: 'orgId is required and must be a known org' });
    const { object, field } = req.query;
    if (!object || !field) return res.status(400).json({ error: 'object and field are required' });
    res.json(await sf.whereUsed(org, object, field));
  })
);

// Fetch selected components of one type from one org (for export).
app.post(
  '/api/export',
  wrap(async (req, res) => {
    const { orgId, type, fullNames } = req.body || {};
    if (!orgId || !type || !Array.isArray(fullNames) || fullNames.length === 0) {
      return res.status(400).json({ error: 'orgId, type and fullNames[] are required' });
    }
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    const map = await sf.fetchMany(org, type, fullNames);
    const items = fullNames.map((fullName) => {
      const c = map.get(fullName) || {};
      return { fullName, present: !!c.present, content: c.content || '', format: c.format || 'json' };
    });
    res.json({ items });
  })
);

// Field-level security export for one object across profiles & permission sets.
app.get(
  '/api/export/field-permissions',
  wrap(async (req, res) => {
    const org = store.getOrg(req.query.orgId);
    if (!org) return res.status(400).json({ error: 'orgId is required and must be a known org' });
    if (!req.query.object) return res.status(400).json({ error: 'object is required' });
    res.json({ rows: await sf.fieldPermissionsReport(org, req.query.object) });
  })
);

// --- Snapshots (drift over time) ------------------------------------------

app.get('/api/snapshots', (req, res) => {
  res.json({ snapshots: snapshots.list() });
});

// Capture an org's metadata for one type as a snapshot.
app.post(
  '/api/snapshots',
  wrap(async (req, res) => {
    const { orgId, type, label } = req.body || {};
    if (!orgId || !type) return res.status(400).json({ error: 'orgId and type are required' });
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });

    const names = await sf.listComponents(org, type);
    const map = names.length ? await sf.fetchMany(org, type, names) : new Map();
    const components = {};
    for (const [fullName, cell] of map) {
      if (cell.present) components[fullName] = { hash: hash(cell.content), content: cell.content };
    }
    const snap = {
      id: snapshots.newId(),
      label: (label || '').trim() || `${org.label} · ${type}`,
      orgId,
      orgLabel: org.label,
      type,
      createdAt: new Date().toISOString(),
      components,
    };
    snapshots.write(snap);
    res.status(201).json({ snapshot: snapshots.summary(snap) });
  })
);

app.delete('/api/snapshots/:id', (req, res) => {
  snapshots.remove(req.params.id);
  res.json({ snapshots: snapshots.list() });
});

// Compare an org's current state against a saved snapshot.
app.post(
  '/api/snapshots/:id/compare',
  wrap(async (req, res) => {
    const snap = snapshots.read(req.params.id);
    if (!snap) return res.status(404).json({ error: 'Snapshot not found' });
    const orgId = (req.body && req.body.orgId) || snap.orgId;
    const org = store.getOrg(orgId);
    if (!org) return res.status(400).json({ error: 'Target org is no longer configured — add it again' });

    const currentNames = await sf.listComponents(org, snap.type);
    const union = [...new Set([...Object.keys(snap.components), ...currentNames])].sort();
    const currentMap = union.length ? await sf.fetchMany(org, snap.type, union) : new Map();

    const results = union.map((fullName) => {
      const snapEntry = snap.components[fullName];
      const cur = currentMap.get(fullName);
      const curPresent = !!(cur && cur.present);
      if (snapEntry && !curPresent) {
        return { fullName, status: 'removed', snapshotContent: snapEntry.content };
      }
      if (!snapEntry && curPresent) {
        return { fullName, status: 'added', currentContent: cur.content };
      }
      if (snapEntry && curPresent && hash(cur.content) !== snapEntry.hash) {
        return { fullName, status: 'changed', snapshotContent: snapEntry.content, currentContent: cur.content };
      }
      return { fullName, status: 'identical' };
    });

    res.json({ snapshot: snapshots.summary(snap), orgLabel: org.label, results });
  })
);

// --- Deploy / clone / delete (WRITE) --------------------------------------

// Returns true if the write is allowed to proceed. When it isn't, writes a 409
// asking the client to confirm a production write, and returns false.
async function guardProduction(org, confirmProduction, res) {
  let sandbox = true;
  try {
    sandbox = await sf.isSandbox(org);
  } catch {
    sandbox = false; // can't tell → treat as production
  }
  if (!sandbox && !confirmProduction) {
    res.status(409).json({ error: `${org.label} is a PRODUCTION org`, needsProductionConfirm: true });
    return false;
  }
  return true;
}

app.post(
  '/api/deploy',
  wrap(async (req, res) => {
    const { sourceOrgId, targetOrgId, type, fullName, confirmProduction } = req.body || {};
    if (!sourceOrgId || !targetOrgId || !type || !fullName) {
      return res.status(400).json({ error: 'sourceOrgId, targetOrgId, type and fullName are required' });
    }
    if (sourceOrgId === targetOrgId) {
      return res.status(400).json({ error: 'Source and target orgs must differ' });
    }
    const source = store.getOrg(sourceOrgId);
    const target = store.getOrg(targetOrgId);
    if (!source || !target) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(target, confirmProduction, res))) return;

    try {
      res.json(await sf.deployComponent(source, target, type, fullName));
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

// Clone many components of one type from source to target.
app.post(
  '/api/deploy-bulk',
  wrap(async (req, res) => {
    const { sourceOrgId, targetOrgId, type, fullNames, confirmProduction } = req.body || {};
    if (!sourceOrgId || !targetOrgId || !type || !Array.isArray(fullNames) || fullNames.length === 0) {
      return res.status(400).json({ error: 'sourceOrgId, targetOrgId, type and fullNames[] are required' });
    }
    if (sourceOrgId === targetOrgId) {
      return res.status(400).json({ error: 'Source and target orgs must differ' });
    }
    const source = store.getOrg(sourceOrgId);
    const target = store.getOrg(targetOrgId);
    if (!source || !target) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(target, confirmProduction, res))) return;

    res.json({ results: await sf.deployMany(source, target, type, fullNames) });
  })
);

// Delete components of one type from an org.
app.post(
  '/api/delete',
  wrap(async (req, res) => {
    const { orgId, type, fullNames, confirmProduction } = req.body || {};
    if (!orgId || !type || !Array.isArray(fullNames) || fullNames.length === 0) {
      return res.status(400).json({ error: 'orgId, type and fullNames[] are required' });
    }
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(org, confirmProduction, res))) return;

    try {
      res.json({ results: await sf.deleteComponents(org, type, fullNames) });
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

// Bulk-create custom fields on an object (WRITE).
app.post(
  '/api/bulk/fields',
  wrap(async (req, res) => {
    const { orgId, object, fields, confirmProduction } = req.body || {};
    if (!orgId || !object || !Array.isArray(fields) || fields.length === 0) {
      return res.status(400).json({ error: 'orgId, object and a non-empty fields array are required' });
    }
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });

    let sandbox = true;
    try {
      sandbox = await sf.isSandbox(org);
    } catch {
      sandbox = false;
    }
    if (!sandbox && !confirmProduction) {
      return res.status(409).json({ error: `${org.label} is a PRODUCTION org`, needsProductionConfirm: true });
    }

    try {
      res.json({ results: await sf.createFields(org, object, fields) });
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

// Create a custom object (WRITE).
app.post(
  '/api/bulk/object',
  wrap(async (req, res) => {
    const { orgId, confirmProduction, ...def } = req.body || {};
    if (!orgId || !def.name) return res.status(400).json({ error: 'orgId and name are required' });
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(org, confirmProduction, res))) return;
    try {
      res.json(await sf.createObject(org, def));
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

// Permission-set / profile parents for field-permission edits.
app.get(
  '/api/permission-parents',
  wrap(async (req, res) => {
    const org = store.getOrg(req.query.orgId);
    if (!org) return res.status(400).json({ error: 'orgId is required and must be a known org' });
    res.json({ parents: await sf.listPermissionParents(org) });
  })
);

// Bulk update field-level security (WRITE).
app.post(
  '/api/update/field-permissions',
  wrap(async (req, res) => {
    const { orgId, object, field, parentIds, read, edit, confirmProduction } = req.body || {};
    if (!orgId || !object || !field || !Array.isArray(parentIds) || parentIds.length === 0) {
      return res.status(400).json({ error: 'orgId, object, field and parentIds[] are required' });
    }
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(org, confirmProduction, res))) return;
    try {
      res.json({ results: await sf.updateFieldPermissions(org, object, field, parentIds, read, edit) });
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

// Bulk field-level security across MANY fields at once (WRITE).
app.post(
  '/api/update/field-permissions-bulk',
  wrap(async (req, res) => {
    const { orgId, object, fields, parentIds, read, edit, confirmProduction } = req.body || {};
    if (!orgId || !object || !Array.isArray(fields) || fields.length === 0 || !Array.isArray(parentIds) || parentIds.length === 0) {
      return res.status(400).json({ error: 'orgId, object, fields[] and parentIds[] are required' });
    }
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(org, confirmProduction, res))) return;
    try {
      res.json({ results: await sf.bulkFieldPermissions(org, object, fields, parentIds, read, edit) });
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

// --- Users: search + effective-access comparison --------------------------

app.get(
  '/api/users',
  wrap(async (req, res) => {
    const org = store.getOrg(req.query.orgId);
    if (!org) return res.status(400).json({ error: 'orgId is required and must be a known org' });
    res.json({ users: await sf.searchUsers(org, req.query.q || '') });
  })
);

app.post(
  '/api/compare-users',
  wrap(async (req, res) => {
    // Accept userIds[] (2+); fall back to the old userAId/userBId pair.
    let { orgId, userIds, userAId, userBId } = req.body || {};
    if (!Array.isArray(userIds)) userIds = [userAId, userBId].filter(Boolean);
    if (!orgId || userIds.length < 2) {
      return res.status(400).json({ error: 'orgId and at least 2 userIds are required' });
    }
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });

    const accesses = await Promise.all(userIds.map((id) => sf.userAccess(org, id)));
    const users = accesses.map((a, i) => ({
      id: userIds[i],
      name: a.name,
      username: a.username,
      profile: a.profile,
      permissionSets: a.permissionSets,
      permissionSetGroups: a.permissionSetGroups,
      publicGroups: a.publicGroups,
    }));

    // Membership-style diff (a value each user either has or doesn't).
    const membershipDiff = (key) => {
      const sets = accesses.map((a) => new Set(a[key]));
      const names = [...new Set(accesses.flatMap((a) => a[key]))].sort();
      return names
        .map((name) => ({ name, cells: sets.map((s) => s.has(name)) }))
        .filter((r) => !r.cells.every((c) => c === r.cells[0]));
    };

    const objFlags = ['R', 'C', 'U', 'D', 'VA', 'MA'];
    const allSame = (cells, eq) => cells.every((c) => eq(c, cells[0]));

    // Objects: a row per sObject where the 6 CRUD flags aren't identical for all users.
    const objNames = [...new Set(accesses.flatMap((a) => Object.keys(a.objects)))].sort();
    const objects = objNames
      .map((name) => ({ name, cells: accesses.map((a) => a.objects[name] || {}) }))
      .filter((r) => !allSame(r.cells, (c, f) => objFlags.every((k) => !!c[k] === !!f[k])));

    // Fields: Read/Edit.
    const fldNames = [...new Set(accesses.flatMap((a) => Object.keys(a.fields)))].sort();
    const fields = fldNames
      .map((name) => ({ name, cells: accesses.map((a) => a.fields[name] || {}) }))
      .filter((r) => !allSame(r.cells, (c, f) => !!c.R === !!f.R && !!c.E === !!f.E));

    const system = membershipDiff('system');
    const apex = membershipDiff('apex');
    const pages = membershipDiff('pages');

    res.json({ users, objects, fields, system, apex, pages });
  })
);

// --- Profile <-> Permission Set conversion (WRITE) ------------------------

app.post(
  '/api/convert/profile-to-permset',
  wrap(async (req, res) => {
    const { orgId, profileName, newName, confirmProduction } = req.body || {};
    if (!orgId || !profileName || !newName) {
      return res.status(400).json({ error: 'orgId, profileName and newName are required' });
    }
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(org, confirmProduction, res))) return;
    try {
      res.json(await sf.profileToPermSet(org, profileName, newName));
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

app.post(
  '/api/convert/permset-to-profile',
  wrap(async (req, res) => {
    const { orgId, permSetName, profileName, confirmProduction } = req.body || {};
    if (!orgId || !permSetName || !profileName) {
      return res.status(400).json({ error: 'orgId, permSetName and profileName are required' });
    }
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(org, confirmProduction, res))) return;
    try {
      res.json(await sf.permSetToProfile(org, permSetName, profileName));
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

// Deploy a whole schema (objects + fields + relationships) in one click (WRITE).
app.post(
  '/api/schema/deploy',
  wrap(async (req, res) => {
    const { orgId, objects, relationships, confirmProduction } = req.body || {};
    if (!orgId || !Array.isArray(objects) || objects.length === 0) {
      return res.status(400).json({ error: 'orgId and a non-empty objects array are required' });
    }
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(org, confirmProduction, res))) return;
    try {
      res.json(await sf.deploySchema(org, objects, relationships || []));
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

// --- Update / edit (WRITE) ------------------------------------------------

app.post(
  '/api/update/fields',
  wrap(async (req, res) => {
    const { orgId, updates, confirmProduction } = req.body || {};
    if (!orgId || !Array.isArray(updates) || updates.length === 0) {
      return res.status(400).json({ error: 'orgId and updates[] are required' });
    }
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(org, confirmProduction, res))) return;
    try {
      res.json({ results: await sf.bulkUpdateFields(org, updates) });
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

app.post(
  '/api/update/validation-rule',
  wrap(async (req, res) => {
    const { orgId, confirmProduction, ...def } = req.body || {};
    if (!orgId || !def.object || !def.name || !def.formula || !def.message) {
      return res.status(400).json({ error: 'orgId, object, name, formula and message are required' });
    }
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(org, confirmProduction, res))) return;
    try {
      res.json(await sf.upsertValidationRule(org, def));
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

app.get(
  '/api/validation-rule',
  wrap(async (req, res) => {
    const org = store.getOrg(req.query.orgId);
    if (!org || !req.query.fullName) return res.status(400).json({ error: 'orgId and fullName required' });
    res.json({ rule: await sf.readValidationRule(org, req.query.fullName) });
  })
);

app.get(
  '/api/listview-columns',
  wrap(async (req, res) => {
    const org = store.getOrg(req.query.orgId);
    if (!org || !req.query.fullName) return res.status(400).json({ error: 'orgId and fullName required' });
    res.json({ columns: await sf.readListViewColumns(org, req.query.fullName) });
  })
);

app.post(
  '/api/update/listview-columns',
  wrap(async (req, res) => {
    const { orgId, views, addFields, removeFields, confirmProduction } = req.body || {};
    if (!orgId || !Array.isArray(views) || views.length === 0) {
      return res.status(400).json({ error: 'orgId and views[] are required' });
    }
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(org, confirmProduction, res))) return;
    try {
      res.json({ results: await sf.updateListViewColumns(org, views, addFields || [], removeFields || []) });
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

app.get(
  '/api/picklist-dependencies',
  wrap(async (req, res) => {
    const org = store.getOrg(req.query.orgId);
    if (!org || !req.query.object) return res.status(400).json({ error: 'orgId and object required' });
    res.json({ rows: await sf.picklistDependencies(org, req.query.object) });
  })
);

app.post(
  '/api/clone/field',
  wrap(async (req, res) => {
    const { orgId, sourceFullName, newName, targetObject, confirmProduction } = req.body || {};
    if (!orgId || !sourceFullName || !newName) {
      return res.status(400).json({ error: 'orgId, sourceFullName and newName are required' });
    }
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(org, confirmProduction, res))) return;
    try {
      res.json(await sf.cloneFieldInOrg(org, sourceFullName, newName, targetObject));
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

// --- Update wave 2 (WRITE) ------------------------------------------------

app.post(
  '/api/update/record-type',
  wrap(async (req, res) => {
    const { orgId, fullName, confirmProduction, ...changes } = req.body || {};
    if (!orgId || !fullName) return res.status(400).json({ error: 'orgId and fullName are required' });
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(org, confirmProduction, res))) return;
    try {
      res.json(await sf.updateRecordType(org, fullName, changes));
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

app.post(
  '/api/update/report-type-columns',
  wrap(async (req, res) => {
    const { orgId, reportType, table, fields, confirmProduction } = req.body || {};
    if (!orgId || !reportType || !table || !Array.isArray(fields) || !fields.length) {
      return res.status(400).json({ error: 'orgId, reportType, table and fields[] are required' });
    }
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(org, confirmProduction, res))) return;
    try {
      res.json(await sf.addReportTypeColumns(org, reportType, table, fields));
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

app.post(
  '/api/clone/object',
  wrap(async (req, res) => {
    const { orgId, sourceObj, newName, confirmProduction } = req.body || {};
    if (!orgId || !sourceObj || !newName) return res.status(400).json({ error: 'orgId, sourceObj and newName are required' });
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(org, confirmProduction, res))) return;
    try {
      res.json(await sf.cloneObjectInOrg(org, sourceObj, newName));
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

app.post(
  '/api/update/workflow',
  wrap(async (req, res) => {
    const { orgId, fullName, active, confirmProduction } = req.body || {};
    if (!orgId || !fullName) return res.status(400).json({ error: 'orgId and fullName are required' });
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(org, confirmProduction, res))) return;
    try {
      res.json(await sf.updateWorkflowActive(org, fullName, active));
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

app.get(
  '/api/field-usage',
  wrap(async (req, res) => {
    const org = store.getOrg(req.query.orgId);
    if (!org || !req.query.object) return res.status(400).json({ error: 'orgId and object required' });
    res.json(await sf.fieldUsage(org, req.query.object));
  })
);

app.get(
  '/api/leads',
  wrap(async (req, res) => {
    const org = store.getOrg(req.query.orgId);
    if (!org) return res.status(400).json({ error: 'orgId is required and must be a known org' });
    res.json({ leads: await sf.searchLeads(org, req.query.q || '') });
  })
);

app.post(
  '/api/convert-leads',
  wrap(async (req, res) => {
    const { orgId, leadIds, convertedStatus, confirmProduction } = req.body || {};
    if (!orgId || !Array.isArray(leadIds) || !leadIds.length) {
      return res.status(400).json({ error: 'orgId and leadIds[] are required' });
    }
    const org = store.getOrg(orgId);
    if (!org) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(org, confirmProduction, res))) return;
    try {
      res.json({ results: await sf.convertLeads(org, leadIds, convertedStatus) });
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

// Package deploy: retrieve from source, deploy to target as one transaction (WRITE).
app.post(
  '/api/package/deploy',
  wrap(async (req, res) => {
    const { sourceOrgId, targetOrgId, members, checkOnly, testLevel, confirmProduction } = req.body || {};
    if (!sourceOrgId || !targetOrgId || !Array.isArray(members) || members.length === 0) {
      return res.status(400).json({ error: 'sourceOrgId, targetOrgId and members[] are required' });
    }
    if (sourceOrgId === targetOrgId) return res.status(400).json({ error: 'Source and target must differ' });
    const source = store.getOrg(sourceOrgId);
    const target = store.getOrg(targetOrgId);
    if (!source || !target) return res.status(404).json({ error: 'Org not found' });
    // A validate-only (checkOnly) run never persists, so it doesn't need the production guard.
    if (!checkOnly && !(await guardProduction(target, confirmProduction, res))) return;
    try {
      res.json(await sf.deployPackage(source, target, members, { checkOnly, testLevel }));
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

app.get(
  '/api/dependencies',
  wrap(async (req, res) => {
    const org = store.getOrg(req.query.orgId) || store.getBaseOrg();
    if (!org) return res.status(400).json({ error: 'No org available' });
    if (!req.query.type || !req.query.name) return res.status(400).json({ error: 'type and name are required' });
    res.json(await sf.dependencies(org, req.query.type, req.query.name));
  })
);

// --- Scheduled jobs (backup / drift) --------------------------------------

app.get('/api/schedules', (req, res) => res.json({ schedules: scheduler.list() }));
app.post(
  '/api/schedules',
  wrap(async (req, res) => {
    const { type, orgId, targetOrgId, metadataTypes } = req.body || {};
    if (!type || !Array.isArray(metadataTypes) || metadataTypes.length === 0) {
      return res.status(400).json({ error: 'type and metadataTypes[] are required' });
    }
    if (type === 'backup' && !orgId) return res.status(400).json({ error: 'orgId is required for a backup job' });
    if (type === 'drift' && !targetOrgId) return res.status(400).json({ error: 'targetOrgId is required for a drift job' });
    res.status(201).json(scheduler.create(req.body));
  })
);
app.delete('/api/schedules/:id', (req, res) => {
  scheduler.remove(req.params.id);
  res.json({ schedules: scheduler.list() });
});
app.post('/api/schedules/:id/toggle', (req, res) => res.json(scheduler.toggle(req.params.id) || {}));
app.post(
  '/api/schedules/:id/run',
  wrap(async (req, res) => res.json((await scheduler.runNow(req.params.id)) || {}))
);

app.get(
  '/api/custom-settings',
  wrap(async (req, res) => {
    const org = store.getOrg(req.query.orgId);
    if (!org) return res.status(400).json({ error: 'orgId is required and must be a known org' });
    res.json({ settings: await sf.listCustomSettings(org) });
  })
);

app.post(
  '/api/copy-custom-setting',
  wrap(async (req, res) => {
    const { sourceOrgId, targetOrgId, name, confirmProduction } = req.body || {};
    if (!sourceOrgId || !targetOrgId || !name) return res.status(400).json({ error: 'sourceOrgId, targetOrgId and name are required' });
    if (sourceOrgId === targetOrgId) return res.status(400).json({ error: 'Source and target must differ' });
    const source = store.getOrg(sourceOrgId);
    const target = store.getOrg(targetOrgId);
    if (!source || !target) return res.status(404).json({ error: 'Org not found' });
    if (!(await guardProduction(target, confirmProduction, res))) return;
    try {
      res.json(await sf.copyCustomSettingData(source, target, name));
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

app.get(
  '/api/search',
  wrap(async (req, res) => {
    const org = store.getOrg(req.query.orgId);
    if (!org) return res.status(400).json({ error: 'orgId is required and must be a known org' });
    if (!req.query.q) return res.status(400).json({ error: 'q (search term) is required' });
    res.json({ hits: await sf.globalSearch(org, req.query.q) });
  })
);

app.get(
  '/api/health',
  wrap(async (req, res) => {
    const org = store.getOrg(req.query.orgId);
    if (!org) return res.status(400).json({ error: 'orgId is required and must be a known org' });
    res.json({ findings: await sf.orgHealthFindings(org, req.query.object || null) });
  })
);

// --- AI (Claude) ----------------------------------------------------------

app.get('/api/ai/status', (req, res) => res.json({ enabled: ai.enabled() }));

app.post(
  '/api/ai/explain-diff',
  wrap(async (req, res) => {
    if (!ai.enabled()) return res.status(400).json({ error: 'AI is not configured (set ANTHROPIC_API_KEY)' });
    try {
      res.json({ text: await ai.explainDiff(req.body || {}) });
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

app.post(
  '/api/ai/deploy-risk',
  wrap(async (req, res) => {
    if (!ai.enabled()) return res.status(400).json({ error: 'AI is not configured (set ANTHROPIC_API_KEY)' });
    try {
      res.json({ text: await ai.deployRisk(req.body || {}) });
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

app.post(
  '/api/ai/schema',
  wrap(async (req, res) => {
    if (!ai.enabled()) return res.status(400).json({ error: 'AI is not configured (set ANTHROPIC_API_KEY)' });
    if (!req.body?.prompt) return res.status(400).json({ error: 'prompt is required' });
    try {
      res.json(await ai.schemaFromPrompt(req.body.prompt));
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

app.post(
  '/api/ai/chat',
  wrap(async (req, res) => {
    if (!ai.enabled()) return res.status(400).json({ error: 'AI is not configured (set ANTHROPIC_API_KEY)' });
    if (!Array.isArray(req.body?.messages)) return res.status(400).json({ error: 'messages[] is required' });
    try {
      res.json(await ai.chat(req.body.messages));
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

app.post(
  '/api/ai/health-insights',
  wrap(async (req, res) => {
    if (!ai.enabled()) return res.status(400).json({ error: 'AI is not configured (set ANTHROPIC_API_KEY)' });
    try {
      res.json({ text: await ai.healthInsights(req.body?.findings || []) });
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

app.post(
  '/api/ai/deployment-plan',
  wrap(async (req, res) => {
    if (!ai.enabled()) return res.status(400).json({ error: 'AI is not configured (set ANTHROPIC_API_KEY)' });
    const { members, sourceOrgId, targetOrgId, checkOnly, testLevel } = req.body || {};
    if (!Array.isArray(members) || members.length === 0) return res.status(400).json({ error: 'members[] is required' });
    try {
      const text = await ai.deploymentPlan({
        members,
        sourceLabel: store.getOrg(sourceOrgId)?.label,
        targetLabel: store.getOrg(targetOrgId)?.label,
        checkOnly,
        testLevel,
      });
      res.json({ text });
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

// NL -> SOQL, then run it read-only against the chosen org.
app.post(
  '/api/ai/soql',
  wrap(async (req, res) => {
    if (!ai.enabled()) return res.status(400).json({ error: 'AI is not configured (set ANTHROPIC_API_KEY)' });
    if (!req.body?.prompt) return res.status(400).json({ error: 'prompt is required' });
    const org = store.getOrg(req.body?.orgId) || store.getBaseOrg();
    if (!org) return res.status(400).json({ error: 'No org available' });
    try {
      const objs = await sf.describeObjects(org);
      const schema = objs.slice(0, 800).map((o) => o.name).join(', ');
      const { soql, explanation } = await ai.soqlFromPrompt({ prompt: req.body.prompt, schema });
      let result = null;
      let error = null;
      if (soql) {
        try {
          result = await sf.runReadOnlyQuery(org, soql);
        } catch (e) {
          error = sfError(e);
        }
      }
      res.json({ soql, explanation, result, error });
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

// Run an (edited) read-only SOQL query — no AI, just the query engine.
app.post(
  '/api/query',
  wrap(async (req, res) => {
    const org = store.getOrg(req.body?.orgId) || store.getBaseOrg();
    if (!org) return res.status(400).json({ error: 'No org available' });
    if (!req.body?.soql) return res.status(400).json({ error: 'soql is required' });
    try {
      res.json(await sf.runReadOnlyQuery(org, req.body.soql));
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

// Generate documentation (description + help text) for undocumented custom fields.
app.post(
  '/api/ai/document',
  wrap(async (req, res) => {
    if (!ai.enabled()) return res.status(400).json({ error: 'AI is not configured (set ANTHROPIC_API_KEY)' });
    const { object, includeDocumented } = req.body || {};
    const org = store.getOrg(req.body?.orgId) || store.getBaseOrg();
    if (!org) return res.status(400).json({ error: 'No org available' });
    if (!object) return res.status(400).json({ error: 'object is required' });
    try {
      const all = await sf.describeObjectFields(org, object);
      const custom = all.filter((f) => f.custom);
      const fields = custom.filter((f) => includeDocumented || !f.helpText);
      if (!fields.length) {
        const note =
          custom.length === 0
            ? 'This object has no custom fields.'
            : `All ${custom.length} custom field(s) already have help text — tick “Include already-documented fields” to regenerate them.`;
        return res.json({ object, scanned: 0, items: [], note });
      }
      const input = fields.map((f) => ({ fullName: `${object}.${f.name}`, label: f.label, type: f.type, picklistValues: f.picklistValues }));
      const { items } = await ai.documentFields({ object, fields: input });
      res.json({ object, scanned: fields.length, items });
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

// Apply generated documentation to the org (write).
app.post(
  '/api/ai/document/apply',
  wrap(async (req, res) => {
    const { object, items, confirmProduction } = req.body || {};
    const org = store.getOrg(req.body?.orgId) || store.getBaseOrg();
    if (!org) return res.status(400).json({ error: 'No org available' });
    if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'items[] is required' });
    if (!(await guardProduction(org, confirmProduction, res))) return;
    try {
      res.json({ results: await sf.applyFieldDocs(org, items) });
    } catch (err) {
      res.status(400).json({ error: sfError(err) });
    }
  })
);

// --- Error handling -------------------------------------------------------

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: sfError(err) });
});

app.listen(PORT, () => {
  console.log(`Metadata Comparator API listening on http://localhost:${PORT}`);
  scheduler.armAll();
});
