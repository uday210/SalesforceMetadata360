const jsforce = require('jsforce');
const cli = require('./cli');

/**
 * Code-based metadata types are fetched through the Tooling API because it
 * returns the raw source as plain text (great for line-by-line diffs).
 * Every other type goes through the SOAP Metadata API (metadata.read) and is
 * serialized to canonical JSON so it can be text-diffed the same way.
 */
const CODE_TYPES = {
  ApexClass: { sobject: 'ApexClass', field: 'Body', ext: 'cls' },
  ApexTrigger: { sobject: 'ApexTrigger', field: 'Body', ext: 'trigger' },
  ApexPage: { sobject: 'ApexPage', field: 'Markup', ext: 'page' },
  ApexComponent: { sobject: 'ApexComponent', field: 'Markup', ext: 'component' },
};

function getConnection(org) {
  return new jsforce.Connection({
    instanceUrl: org.instanceUrl,
    accessToken: org.sessionId,
    version: org.apiVersion || '60.0',
  });
}

function isAuthError(err) {
  return (
    err?.errorCode === 'INVALID_SESSION_ID' ||
    /session.*(expired|invalid)|INVALID_SESSION/i.test(err?.message || '')
  );
}

async function refreshCliToken(org) {
  const auth = await cli.getCliAuth(org.cliUsername);
  org.sessionId = auth.accessToken;
  org.instanceUrl = auth.instanceUrl;
}

/**
 * Run an operation against an org. CLI-sourced orgs acquire a token on demand
 * (e.g. after being restored from disk with no stored token) and transparently
 * refresh + retry once if the token has expired.
 */
async function runWithConn(org, fn) {
  const isCli = org.source === 'cli' && org.cliUsername;
  if (isCli && !org.sessionId) await refreshCliToken(org);
  try {
    return await fn(getConnection(org));
  } catch (err) {
    if (isCli && isAuthError(err)) {
      await refreshCliToken(org);
      return await fn(getConnection(org));
    }
    throw err;
  }
}

/**
 * Resolve an API version the org actually supports. `/services/data/` lists
 * every supported version and never depends on a specific version path, so it
 * won't 404 on older orgs. Falls back to the requested version if the list
 * can't be read.
 */
async function resolveApiVersion(conn, requested) {
  try {
    const versions = await conn.request('/services/data/');
    const supported = (versions || []).map((v) => v.version);
    if (supported.includes(requested)) return requested;
    const latest = supported.sort((a, b) => parseFloat(b) - parseFloat(a))[0];
    return latest || requested;
  } catch {
    return requested;
  }
}

/**
 * Validate credentials with a lightweight authenticated query and pin the org
 * to a supported API version. Throws with a clear message on failure.
 */
async function verifyOrg(org) {
  return runWithConn(org, async (conn) => {
    const resolved = await resolveApiVersion(conn, org.apiVersion);
    if (resolved !== org.apiVersion) {
      org.apiVersion = resolved; // persisted on the stored org for later calls
      conn = getConnection(org);
    }
    const res = await conn.query('SELECT Id, Name, InstanceName, IsSandbox FROM Organization');
    const o = (res.records || [])[0] || {};
    return {
      orgId: o.Id,
      name: o.Name,
      instance: o.InstanceName,
      isSandbox: o.IsSandbox,
      apiVersion: org.apiVersion,
    };
  });
}

/** All metadata type names available in the org (e.g. ApexClass, Flow, CustomObject). */
async function describeTypes(org) {
  return runWithConn(org, async (conn) => {
    const meta = await conn.metadata.describe(org.apiVersion);
    return (meta.metadataObjects || [])
      .map((m) => m.xmlName)
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
  });
}

/** Full names of every component of a given type in the org. */
async function listComponents(org, type) {
  return runWithConn(org, async (conn) => {
    const res = await conn.metadata.list([{ type }], org.apiVersion);
    const arr = Array.isArray(res) ? res : res ? [res] : [];
    return arr
      .map((f) => f.fullName)
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
  });
}

function escapeSoql(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Turn free text into a valid Salesforce API name base (no __c): letters, digits
 * and single underscores, starting with a letter. The __c suffix is stripped
 * first so it isn't mangled by the "no consecutive underscores" rule.
 */
function sanitizeApiName(name) {
  let s = String(name || '').trim().replace(/__c$/i, '');
  s = s.replace(/[^a-zA-Z0-9]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  if (s && !/^[a-zA-Z]/.test(s)) s = `X_${s}`;
  return s;
}

/** Canonical object API name: custom (__c) names are sanitized; standard kept. */
function canonicalObjApi(name) {
  const s = String(name || '').trim();
  return /__c$/i.test(s) ? `${sanitizeApiName(s)}__c` : s;
}

/** Recursively sort object keys so two orgs serialize identically when equal. */
function stableSort(value) {
  if (Array.isArray(value)) return value.map(stableSort);
  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce((acc, key) => {
        acc[key] = stableSort(value[key]);
        return acc;
      }, {});
  }
  return value;
}

function serialize(record) {
  return JSON.stringify(stableSort(record), null, 2);
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

const formatFor = (type) => (CODE_TYPES[type] ? CODE_TYPES[type].ext : 'json');

/**
 * Fetch one component from one org.
 * Returns { present, content, format } — content is "" when not present.
 */
async function fetchComponent(org, type, fullName) {
  const map = await fetchMany(org, type, [fullName]);
  return map.get(fullName);
}

/**
 * Fetch many components of one type from one org in as few API calls as
 * possible. Returns a Map of fullName -> { present, content, format }.
 */
async function fetchMany(org, type, fullNames) {
  return runWithConn(org, async (conn) => {
    const map = new Map();

    if (CODE_TYPES[type]) {
      const { sobject, field, ext } = CODE_TYPES[type];
      // One Tooling query per chunk of names instead of one query per name.
      for (const names of chunk(fullNames, 200)) {
        const inList = names.map((n) => `'${escapeSoql(n)}'`).join(',');
        const soql = `SELECT Name, ${field} FROM ${sobject} WHERE Name IN (${inList})`;
        const res = await conn.tooling.query(soql);
        for (const rec of res.records || []) {
          map.set(rec.Name, { present: true, content: rec[field] || '', format: ext });
        }
      }
    } else {
      // The Metadata API read() accepts up to 10 full names per call.
      for (const names of chunk(fullNames, 10)) {
        const read = await conn.metadata.read(type, names);
        const arr = Array.isArray(read) ? read : read ? [read] : [];
        for (const rec of arr) {
          if (rec && rec.fullName) {
            map.set(rec.fullName, { present: true, content: serialize(rec), format: 'json' });
          }
        }
      }
    }

    // Anything we didn't get back simply doesn't exist in this org.
    for (const name of fullNames) {
      if (!map.has(name)) map.set(name, { present: false, content: '', format: formatFor(type) });
    }
    return map;
  });
}

/** All sObjects in the org with a few headline properties. */
async function describeObjects(org) {
  return runWithConn(org, async (conn) => {
    const r = await conn.describeGlobal();
    return (r.sobjects || [])
      .map((s) => ({
        name: s.name,
        label: s.label,
        custom: s.custom,
        keyPrefix: s.keyPrefix,
        queryable: s.queryable,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });
}

/** Field-level data dictionary for one object. */
async function describeObjectFields(org, objectName) {
  return runWithConn(org, async (conn) => {
    const d = await conn.sobject(objectName).describe();
    return (d.fields || []).map((f) => ({
      name: f.name,
      label: f.label,
      type: f.type,
      length: f.length || f.precision || '',
      required: f.nillable === false && f.defaultedOnCreate === false && f.type !== 'boolean',
      unique: !!f.unique,
      externalId: !!f.externalId,
      custom: !!f.custom,
      formula: f.calculatedFormula || '',
      referenceTo: (f.referenceTo || []).join(', '),
      picklistValues: (f.picklistValues || []).map((p) => p.value).join(' | '),
      helpText: f.inlineHelpText || '',
    }));
  });
}

/** Build a CustomField Metadata API payload from a simple field definition. */
function buildFieldMetadata(objectName, f) {
  const base = sanitizeApiName(f.name || f.label);
  if (!base) throw new Error(`Field "${f.label || ''}" needs a valid API name`);
  const name = `${base}__c`;
  const md = { fullName: `${objectName}.${name}`, label: f.label || name, type: f.type };

  switch (f.type) {
    case 'Text':
      md.length = Number(f.length) || 255;
      break;
    case 'TextArea':
      break;
    case 'LongTextArea':
    case 'Html':
      md.length = Number(f.length) || 32768;
      md.visibleLines = Number(f.visibleLines) || 3;
      break;
    case 'Number':
    case 'Currency':
    case 'Percent':
      md.precision = Number(f.precision) || 18;
      md.scale = Number(f.scale) || 0;
      break;
    case 'Checkbox':
      md.defaultValue = false;
      break;
    case 'Picklist':
    case 'MultiselectPicklist': {
      const values = String(f.picklistValues || '')
        .split(/[|,\n]/)
        .map((v) => v.trim())
        .filter(Boolean);
      md.valueSet = {
        valueSetDefinition: {
          sorted: false,
          value: values.map((v) => ({ fullName: v, default: false, label: v })),
        },
      };
      if (f.type === 'MultiselectPicklist') md.visibleLines = 4;
      break;
    }
    case 'Lookup':
    case 'MasterDetail':
      if (!f.referenceTo) throw new Error(`Field "${f.label || base}" needs a referenced object`);
      md.referenceTo = f.referenceTo;
      md.relationshipName = base;
      md.relationshipLabel = f.label || base;
      break;
    default:
      break; // Date, DateTime, Email, Phone, Url, Time need no extra props
  }

  // required isn't valid on some types
  if (f.required && !['Checkbox', 'LongTextArea', 'Html', 'MasterDetail'].includes(f.type)) {
    md.required = true;
  }
  return md;
}

/** Bulk-create custom fields on an object. Returns a per-field result list. */
async function createFields(org, objectName, fields) {
  return runWithConn(org, async (conn) => {
    const payloads = fields.map((f) => buildFieldMetadata(objectName, f));
    const res = await conn.metadata.create('CustomField', payloads);
    const arr = Array.isArray(res) ? res : [res];
    return arr.map((r, i) => ({
      fullName: payloads[i].fullName,
      success: !!r.success,
      errors: []
        .concat(r.errors || [])
        .map((e) => e.message || e.statusCode)
        .join('; '),
    }));
  });
}

async function queryAll(conn, soql) {
  let res = await conn.query(soql);
  const records = [...(res.records || [])];
  while (!res.done && res.nextRecordsUrl) {
    res = await conn.queryMore(res.nextRecordsUrl);
    records.push(...(res.records || []));
  }
  return records;
}

/** Field-level security across profiles & permission sets for one object. */
async function fieldPermissionsReport(org, object) {
  return runWithConn(org, async (conn) => {
    const recs = await queryAll(
      conn,
      `SELECT Field, PermissionsRead, PermissionsEdit, Parent.Label, Parent.Type ` +
        `FROM FieldPermissions WHERE SobjectType = '${escapeSoql(object)}' ORDER BY Field`
    );
    return recs.map((r) => ({
      field: r.Field,
      read: r.PermissionsRead,
      edit: r.PermissionsEdit,
      parent: r.Parent && r.Parent.Label,
      parentType: (r.Parent && r.Parent.Type) || '',
    }));
  });
}

/** Clone many components of one type from source to target org. */
async function deployMany(sourceOrg, targetOrg, type, fullNames) {
  const results = [];
  for (const fullName of fullNames) {
    try {
      const r = await deployComponent(sourceOrg, targetOrg, type, fullName);
      results.push({ fullName, success: true, created: r.created });
    } catch (e) {
      results.push({ fullName, success: false, errors: e.message || String(e) });
    }
  }
  return results;
}

/**
 * Delete components of one type. Retries failures in multiple passes because
 * an object can't be deleted while another still references it — each
 * successful deletion frees up the next (dependency ordering).
 */
async function deleteComponents(org, type, fullNames) {
  return runWithConn(org, async (conn) => {
    const results = new Map();
    let pending = [...new Set(fullNames)];

    for (let pass = 0; pass < 6 && pending.length; pass++) {
      const failed = [];
      let progressed = false;
      for (const group of chunk(pending, 10)) {
        const res = await conn.metadata.delete(type, group);
        const arr = Array.isArray(res) ? res : [res];
        arr.forEach((r, i) => {
          const name = r.fullName || group[i];
          if (r.success) {
            results.set(name, { fullName: name, success: true, errors: '' });
            progressed = true;
          } else {
            results.set(name, { fullName: name, success: false, errors: errStr(r) });
            failed.push(name);
          }
        });
      }
      pending = failed;
      if (!progressed) break; // nothing deleted this pass → remaining are truly blocked
    }

    return fullNames.map((fn) => results.get(fn) || { fullName: fn, success: false, errors: 'Not processed' });
  });
}

const withC = (n) => (/__c$/i.test(n) ? n : `${n}__c`);
const errStr = (r) =>
  []
    .concat((r && r.errors) || [])
    .map((e) => e.message || e.statusCode)
    .join('; ');

/**
 * Deploy a whole schema in one shot: create the new custom objects, then all
 * their fields (scalar + relationship). Relationships create a Lookup/
 * Master-Detail field on the child referencing the parent. Existing objects
 * (isNew === false) are not created but can be relationship targets.
 */
async function deploySchema(org, objects, relationships) {
  return runWithConn(org, async (conn) => {
    const results = { objects: [], fields: [] };
    const newObjects = (objects || []).filter((o) => o.isNew !== false && o.apiName);

    // 1. Create objects (max 10 per Metadata API create call).
    const objMd = newObjects.map((o) => {
      const label = o.label || o.apiName;
      return {
        fullName: `${sanitizeApiName(o.apiName)}__c`,
        label,
        pluralLabel: o.pluralLabel || `${label}s`,
        nameField:
          o.nameType === 'AutoNumber'
            ? { type: 'AutoNumber', label: `${label} Number`, displayFormat: 'A-{0000}' }
            : { type: 'Text', label: `${label} Name` },
        deploymentStatus: 'Deployed',
        sharingModel: 'ReadWrite',
      };
    });
    for (const group of chunk(objMd, 10)) {
      const res = await conn.metadata.create('CustomObject', group);
      (Array.isArray(res) ? res : [res]).forEach((r, i) =>
        results.objects.push({ fullName: group[i].fullName, success: !!r.success, errors: errStr(r) })
      );
    }

    // 2. Build all fields.
    const fieldMd = [];
    for (const o of newObjects) {
      const objApi = `${sanitizeApiName(o.apiName)}__c`;
      for (const f of o.fields || []) {
        if (f && (f.label || f.name)) fieldMd.push(buildFieldMetadata(objApi, f));
      }
    }
    for (const rel of relationships || []) {
      if (!rel.childApi || !rel.parentApi) continue;
      const childApi = canonicalObjApi(rel.childApi);
      const parentApi = canonicalObjApi(rel.parentApi);
      const relName = sanitizeApiName(rel.relName || rel.label || parentApi);
      fieldMd.push({
        fullName: `${childApi}.${relName}__c`,
        label: rel.label || rel.parentApi,
        type: rel.type === 'MasterDetail' ? 'MasterDetail' : 'Lookup',
        referenceTo: parentApi,
        relationshipLabel: rel.label || rel.parentApi,
        relationshipName: relName,
      });
    }
    for (const group of chunk(fieldMd, 10)) {
      const res = await conn.metadata.create('CustomField', group);
      (Array.isArray(res) ? res : [res]).forEach((r, i) =>
        results.fields.push({ fullName: group[i].fullName, success: !!r.success, errors: errStr(r) })
      );
    }
    return results;
  });
}

/** Search active users by name/username. */
async function searchUsers(org, q) {
  return runWithConn(org, async (conn) => {
    const where = q
      ? `AND (Name LIKE '%${escapeSoql(q)}%' OR Username LIKE '%${escapeSoql(q)}%')`
      : '';
    const recs = await queryAll(
      conn,
      `SELECT Id, Name, Username, Profile.Name FROM User WHERE IsActive = true ${where} ORDER BY Name LIMIT 200`
    );
    return recs.map((r) => ({
      id: r.Id,
      name: r.Name,
      username: r.Username,
      profile: r.Profile && r.Profile.Name,
    }));
  });
}

/**
 * Aggregate a user's EFFECTIVE access: the union of their profile and every
 * assigned permission set (PermissionSetAssignment includes the profile's
 * owned permission set), across object perms, field perms and system perms.
 */
async function userAccess(org, userId) {
  return runWithConn(org, async (conn) => {
    const u = (
      await conn.query(
        `SELECT Name, Username, Profile.Name FROM User WHERE Id = '${escapeSoql(userId)}'`
      )
    ).records[0] || {};

    const psa = await queryAll(
      conn,
      `SELECT PermissionSetId, PermissionSet.Label, PermissionSet.IsOwnedByProfile ` +
        `FROM PermissionSetAssignment WHERE AssigneeId = '${escapeSoql(userId)}'`
    );
    const psIds = psa.map((r) => r.PermissionSetId);
    const permissionSets = psa
      .filter((r) => r.PermissionSet && !r.PermissionSet.IsOwnedByProfile)
      .map((r) => r.PermissionSet.Label);

    const out = {
      name: u.Name,
      username: u.Username,
      profile: u.Profile && u.Profile.Name,
      permissionSets,
      permissionSetGroups: [],
      publicGroups: [],
      objects: {},
      fields: {},
      system: [],
      apex: [],
      pages: [],
    };

    // Group memberships (independent of permission-set queries).
    try {
      const psg = await queryAll(
        conn,
        `SELECT PermissionSetGroup.MasterLabel FROM PermissionSetAssignment ` +
          `WHERE AssigneeId = '${escapeSoql(userId)}' AND PermissionSetGroupId != null`
      );
      out.permissionSetGroups = [
        ...new Set(psg.map((r) => r.PermissionSetGroup && r.PermissionSetGroup.MasterLabel).filter(Boolean)),
      ];
    } catch {
      /* ignore */
    }
    try {
      const gm = await queryAll(
        conn,
        `SELECT Group.Name FROM GroupMember WHERE UserOrGroupId = '${escapeSoql(userId)}' AND Group.Type = 'Regular'`
      );
      out.publicGroups = [...new Set(gm.map((g) => g.Group && g.Group.Name).filter(Boolean))];
    } catch {
      /* ignore */
    }

    if (psIds.length === 0) return out;
    const inList = psIds.map((id) => `'${escapeSoql(id)}'`).join(',');

    // Object permissions (OR-combined across all parents).
    for (const r of await queryAll(
      conn,
      `SELECT SobjectType, PermissionsRead, PermissionsCreate, PermissionsEdit, PermissionsDelete, ` +
        `PermissionsViewAllRecords, PermissionsModifyAllRecords FROM ObjectPermissions WHERE ParentId IN (${inList})`
    )) {
      const o = out.objects[r.SobjectType] || (out.objects[r.SobjectType] = {});
      o.R = o.R || r.PermissionsRead;
      o.C = o.C || r.PermissionsCreate;
      o.U = o.U || r.PermissionsEdit;
      o.D = o.D || r.PermissionsDelete;
      o.VA = o.VA || r.PermissionsViewAllRecords;
      o.MA = o.MA || r.PermissionsModifyAllRecords;
    }

    // Field permissions.
    for (const r of await queryAll(
      conn,
      `SELECT Field, PermissionsRead, PermissionsEdit FROM FieldPermissions WHERE ParentId IN (${inList})`
    )) {
      const f = out.fields[r.Field] || (out.fields[r.Field] = {});
      f.R = f.R || r.PermissionsRead;
      f.E = f.E || r.PermissionsEdit;
    }

    // System (user) permissions — dynamic Permissions* columns on PermissionSet.
    const desc = await conn.sobject('PermissionSet').describe();
    const permCols = desc.fields.map((f) => f.name).filter((n) => /^Permissions/.test(n));
    const enabled = new Set();
    for (const r of await queryAll(
      conn,
      `SELECT ${permCols.join(', ')} FROM PermissionSet WHERE Id IN (${inList})`
    )) {
      for (const col of permCols) if (r[col]) enabled.add(col.replace(/^Permissions/, ''));
    }
    out.system = [...enabled].sort();

    // Apex class + Visualforce page access (via SetupEntityAccess).
    try {
      const sea = await queryAll(
        conn,
        `SELECT SetupEntityId, SetupEntityType FROM SetupEntityAccess ` +
          `WHERE ParentId IN (${inList}) AND SetupEntityType IN ('ApexClass', 'ApexPage')`
      );
      const idNames = async (sobject, ids) => {
        const map = new Map();
        for (const g of chunk([...new Set(ids)], 200)) {
          if (!g.length) continue;
          const recs = await queryAll(
            conn,
            `SELECT Id, Name FROM ${sobject} WHERE Id IN (${g.map((i) => `'${i}'`).join(',')})`
          );
          recs.forEach((r) => map.set(r.Id, r.Name));
        }
        return map;
      };
      const classIds = sea.filter((s) => s.SetupEntityType === 'ApexClass').map((s) => s.SetupEntityId);
      const pageIds = sea.filter((s) => s.SetupEntityType === 'ApexPage').map((s) => s.SetupEntityId);
      const classMap = await idNames('ApexClass', classIds);
      const pageMap = await idNames('ApexPage', pageIds);
      out.apex = [...new Set(classIds.map((id) => classMap.get(id)).filter(Boolean))].sort();
      out.pages = [...new Set(pageIds.map((id) => pageMap.get(id)).filter(Boolean))].sort();
    } catch {
      /* ignore */
    }

    return out;
  });
}

/** Create a custom object. */
async function createObject(org, def) {
  return runWithConn(org, async (conn) => {
    const base = sanitizeApiName(def.name);
    if (!base) throw new Error('A valid object API name is required');
    const name = `${base}__c`;
    const label = def.label || def.name || name;
    const md = {
      fullName: name,
      label,
      pluralLabel: def.pluralLabel || `${label}s`,
      nameField:
        def.nameType === 'AutoNumber'
          ? { type: 'AutoNumber', label: `${label} Number`, displayFormat: def.displayFormat || 'A-{0000}' }
          : { type: 'Text', label: `${label} Name` },
      deploymentStatus: 'Deployed',
      sharingModel: 'ReadWrite',
    };
    const res = await conn.metadata.create('CustomObject', md);
    const r = Array.isArray(res) ? res[0] : res;
    if (!r || !r.success) {
      const errs = []
        .concat((r && r.errors) || [])
        .map((e) => e.message || e.statusCode)
        .join('; ');
      throw new Error(errs || 'Create failed');
    }
    return { success: true, fullName: r.fullName };
  });
}

/**
 * Bulk set field-level security (Read/Edit) by upserting FieldPermissions
 * records for one field across the given profiles/permission set parent ids.
 */
async function updateFieldPermissions(org, object, field, parentIds, read, edit) {
  return runWithConn(org, async (conn) => {
    const full = `${object}.${field}`;
    // Find existing FieldPermissions rows so we update rather than duplicate.
    const existing = await queryAll(
      conn,
      `SELECT Id, ParentId FROM FieldPermissions WHERE Field = '${escapeSoql(full)}' AND ParentId IN (${parentIds
        .map((p) => `'${escapeSoql(p)}'`)
        .join(',')})`
    );
    const byParent = new Map(existing.map((r) => [r.ParentId, r.Id]));
    const results = [];
    for (const parentId of parentIds) {
      const rec = {
        SobjectType: object,
        Field: full,
        PermissionsRead: !!read,
        PermissionsEdit: !!edit,
      };
      try {
        if (byParent.has(parentId)) {
          const r = await conn.sobject('FieldPermissions').update({ Id: byParent.get(parentId), ...rec });
          results.push({ parentId, success: r.success, errors: (r.errors || []).join('; ') });
        } else {
          const r = await conn.sobject('FieldPermissions').create({ ParentId: parentId, ...rec });
          results.push({ parentId, success: r.success, errors: (r.errors || []).join('; ') });
        }
      } catch (e) {
        results.push({ parentId, success: false, errors: e.message || String(e) });
      }
    }
    return results;
  });
}

/**
 * Bulk field-level security: set Read/Edit for MANY fields across MANY
 * profiles/permission sets in one pass. Existing rows are updated, missing
 * ones created; uses SObject-collection calls (chunked at 200) for speed.
 * Edit implies Read (Salesforce rejects Edit-without-Read).
 */
async function bulkFieldPermissions(org, object, fields, parentIds, read, edit) {
  const effRead = !!read || !!edit;
  return runWithConn(org, async (conn) => {
    const fulls = fields.map((f) => `${object}.${f}`);
    const existing = [];
    for (const fgroup of chunk(fulls, 150)) {
      const rows = await queryAll(
        conn,
        `SELECT Id, Field, ParentId FROM FieldPermissions WHERE Field IN (${fgroup
          .map((f) => `'${escapeSoql(f)}'`)
          .join(',')}) AND ParentId IN (${parentIds.map((p) => `'${escapeSoql(p)}'`).join(',')})`
      );
      existing.push(...rows);
    }
    const key = (field, parent) => `${field}::${parent}`;
    const byKey = new Map(existing.map((r) => [key(r.Field, r.ParentId), r.Id]));

    const creates = [];
    const updates = [];
    let skipped = 0;
    for (const full of fulls) {
      for (const parentId of parentIds) {
        const id = byKey.get(key(full, parentId));
        const rec = { SobjectType: object, Field: full, PermissionsRead: effRead, PermissionsEdit: !!edit };
        if (id) updates.push({ Id: id, ...rec });
        else if (effRead) creates.push({ ParentId: parentId, ...rec });
        else skipped++; // nothing to revoke (no existing row and no access requested)
      }
    }

    const results = { total: fulls.length * parentIds.length, created: 0, updated: 0, failed: 0, skipped, errors: [] };
    const collect = (res, kind) => {
      [].concat(res).forEach((r) => {
        if (r && r.success) results[kind]++;
        else {
          results.failed++;
          if (results.errors.length < 25) {
            results.errors.push([].concat((r && r.errors) || []).map((e) => e.message || e.statusCode || String(e)).join('; '));
          }
        }
      });
    };
    for (const grp of chunk(creates, 200)) if (grp.length) collect(await conn.sobject('FieldPermissions').create(grp, { allOrNone: false }), 'created');
    for (const grp of chunk(updates, 200)) if (grp.length) collect(await conn.sobject('FieldPermissions').update(grp, { allOrNone: false }), 'updated');
    return results;
  });
}

/** List permission-set parents (permission sets + profile-owned) for FLS edits. */
async function listPermissionParents(org) {
  return runWithConn(org, async (conn) => {
    const recs = await queryAll(
      conn,
      `SELECT Id, Label, Type, Profile.Name FROM PermissionSet ORDER BY Type, Label`
    );
    return recs.map((r) => ({
      id: r.Id,
      label: r.Type === 'Profile' && r.Profile ? `${r.Profile.Name} (profile)` : r.Label,
      type: r.Type,
    }));
  });
}

const TAB_VIS_TO_SETTING = { DefaultOn: 'Visible', DefaultOff: 'Available', Hidden: 'None' };
const arr = (v) => (Array.isArray(v) ? v : v ? [v] : []);

/**
 * Convert a Profile into a NEW Permission Set. Only the additive, transferable
 * grants are copied (permission sets can't hold login hours, IP ranges, layout
 * assignments, or default record types). tabVisibilities map to tabSettings.
 */
async function profileToPermSet(org, profileName, newName) {
  return runWithConn(org, async (conn) => {
    const p = await conn.metadata.read('Profile', profileName);
    if (!p || !p.fullName) throw new Error(`Profile "${profileName}" not found`);
    const apiName = String(newName || '').trim().replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (!apiName) throw new Error('A valid Permission Set API name is required');

    const ps = {
      fullName: apiName,
      label: newName,
      description: `Converted from profile ${profileName}`,
      hasActivationRequired: false,
      objectPermissions: arr(p.objectPermissions).filter((o) => o.allowRead),
      fieldPermissions: arr(p.fieldPermissions).filter((f) => f.readable || f.editable),
      classAccesses: arr(p.classAccesses).filter((c) => c.enabled),
      pageAccesses: arr(p.pageAccesses).filter((c) => c.enabled),
      userPermissions: arr(p.userPermissions).filter((u) => u.enabled),
      customPermissions: arr(p.customPermissions).filter((c) => c.enabled),
      applicationVisibilities: arr(p.applicationVisibilities)
        .filter((a) => a.visible)
        .map((a) => ({ application: a.application, visible: true })),
      recordTypeVisibilities: arr(p.recordTypeVisibilities)
        .filter((r) => r.visible)
        .map((r) => ({ recordType: r.recordType, visible: true })),
      tabSettings: arr(p.tabVisibilities)
        .map((t) => ({ tab: t.tab, visibility: TAB_VIS_TO_SETTING[t.visibility] || 'Available' }))
        .filter((t) => t.visibility !== 'None'),
    };

    const res = await conn.metadata.create('PermissionSet', ps);
    const r = Array.isArray(res) ? res[0] : res;
    if (!r || !r.success) {
      const errs = [].concat((r && r.errors) || []).map((e) => e.message || e.statusCode).join('; ');
      throw new Error(errs || 'Conversion failed');
    }
    return {
      success: true,
      fullName: r.fullName,
      counts: {
        objects: ps.objectPermissions.length,
        fields: ps.fieldPermissions.length,
        system: ps.userPermissions.length,
        apex: ps.classAccesses.length,
      },
    };
  });
}

/**
 * Merge a Permission Set's grants INTO an existing Profile (additive: turns the
 * granted flags on; never turns anything off), then update the profile.
 */
async function permSetToProfile(org, permSetName, profileName) {
  return runWithConn(org, async (conn) => {
    const ps = await conn.metadata.read('PermissionSet', permSetName);
    if (!ps || !ps.fullName) throw new Error(`Permission Set "${permSetName}" not found`);
    const prof = await conn.metadata.read('Profile', profileName);
    if (!prof || !prof.fullName) throw new Error(`Profile "${profileName}" not found`);

    const mergeBy = (targetArr, sourceArr, key, apply) => {
      const target = arr(targetArr).slice();
      const index = new Map(target.map((t) => [t[key], t]));
      let changed = 0;
      for (const s of arr(sourceArr)) {
        const existing = index.get(s[key]);
        if (existing) {
          if (apply(existing, s)) changed++;
        } else {
          const created = {};
          created[key] = s[key];
          apply(created, s);
          target.push(created);
          index.set(s[key], created);
          changed++;
        }
      }
      return { target, changed };
    };

    const obj = mergeBy(prof.objectPermissions, ps.objectPermissions, 'object', (t, s) => {
      let c = false;
      for (const k of ['allowRead', 'allowCreate', 'allowEdit', 'allowDelete', 'viewAllRecords', 'modifyAllRecords']) {
        if (s[k] && !t[k]) { t[k] = true; c = true; }
      }
      return c;
    });
    const fld = mergeBy(prof.fieldPermissions, ps.fieldPermissions, 'field', (t, s) => {
      let c = false;
      for (const k of ['readable', 'editable']) if (s[k] && !t[k]) { t[k] = true; c = true; }
      return c;
    });
    const usr = mergeBy(prof.userPermissions, ps.userPermissions, 'name', (t, s) => {
      if (s.enabled && !t.enabled) { t.enabled = true; return true; }
      return false;
    });
    const cls = mergeBy(prof.classAccesses, ps.classAccesses, 'apexClass', (t, s) => {
      if (s.enabled && !t.enabled) { t.enabled = true; return true; }
      return false;
    });
    const pg = mergeBy(prof.pageAccesses, ps.pageAccesses, 'apexPage', (t, s) => {
      if (s.enabled && !t.enabled) { t.enabled = true; return true; }
      return false;
    });

    const updated = {
      fullName: profileName,
      objectPermissions: obj.target,
      fieldPermissions: fld.target,
      userPermissions: usr.target,
      classAccesses: cls.target,
      pageAccesses: pg.target,
    };
    const res = await conn.metadata.update('Profile', updated);
    const r = Array.isArray(res) ? res[0] : res;
    if (!r || !r.success) {
      const errs = [].concat((r && r.errors) || []).map((e) => e.message || e.statusCode).join('; ');
      throw new Error(errs || 'Merge failed');
    }
    return {
      success: true,
      fullName: profileName,
      counts: { objects: obj.changed, fields: fld.changed, system: usr.changed, apex: cls.changed, pages: pg.changed },
    };
  });
}

/**
 * Bulk-update existing custom fields. Reads each field's current metadata then
 * applies only the provided changes (label/length/help/required) so nothing
 * else is wiped, then updates.
 */
async function bulkUpdateFields(org, updates) {
  return runWithConn(org, async (conn) => {
    const names = updates.map((u) => u.fullName);
    const results = [];
    for (const group of chunk(names, 10)) {
      const read = await conn.metadata.read('CustomField', group);
      const existing = Array.isArray(read) ? read : [read];
      const byName = new Map(existing.filter((r) => r && r.fullName).map((r) => [r.fullName, r]));
      const payloads = group
        .map((fn) => {
          const cur = byName.get(fn);
          const change = updates.find((u) => u.fullName === fn) || {};
          if (!cur) return null;
          if (change.label != null && change.label !== '') cur.label = change.label;
          if (change.length != null && change.length !== '') cur.length = Number(change.length);
          if (change.inlineHelpText != null) cur.inlineHelpText = change.inlineHelpText;
          if (change.required != null && !['Checkbox', 'MasterDetail'].includes(cur.type))
            cur.required = !!change.required;
          return cur;
        })
        .filter(Boolean);
      if (!payloads.length) continue;
      const res = await conn.metadata.update('CustomField', payloads);
      (Array.isArray(res) ? res : [res]).forEach((r, i) =>
        results.push({ fullName: payloads[i].fullName, success: !!r.success, errors: errStr(r) })
      );
    }
    return results;
  });
}

/** Read a validation rule's current definition (to populate an edit form). */
async function readValidationRule(org, fullName) {
  return runWithConn(org, async (conn) => {
    const md = await conn.metadata.read('ValidationRule', fullName);
    const r = Array.isArray(md) ? md[0] : md;
    if (!r || !r.fullName) return null;
    return {
      active: r.active !== false,
      formula: r.errorConditionFormula || '',
      message: r.errorMessage || '',
      errorField: r.errorDisplayField || '',
      description: r.description || '',
    };
  });
}

/** Upsert (create or update) a validation rule. */
async function upsertValidationRule(org, def) {
  return runWithConn(org, async (conn) => {
    const name = sanitizeApiName(def.name);
    const md = {
      fullName: `${def.object}.${name}`,
      active: def.active !== false,
      errorConditionFormula: def.formula,
      errorMessage: def.message,
      description: def.description || '',
    };
    if (def.errorField) md.errorDisplayField = def.errorField;
    const res = await conn.metadata.upsert('ValidationRule', md);
    const r = Array.isArray(res) ? res[0] : res;
    if (!r || !r.success) throw new Error(errStr(r) || 'Validation rule save failed');
    return { success: true, fullName: r.fullName, created: r.created };
  });
}

/** Read a list view's current columns (field API names). */
async function readListViewColumns(org, fullName) {
  return runWithConn(org, async (conn) => {
    const md = await conn.metadata.read('ListView', fullName);
    const rec = Array.isArray(md) ? md[0] : md;
    return rec && rec.fullName ? [].concat(rec.columns || []) : [];
  });
}

/** Add and/or remove columns across several list views. */
async function updateListViewColumns(org, views, addFields, removeFields) {
  return runWithConn(org, async (conn) => {
    const results = [];
    for (const group of chunk(views, 10)) {
      const read = await conn.metadata.read('ListView', group);
      const arr = Array.isArray(read) ? read : [read];
      const payloads = arr
        .filter((r) => r && r.fullName)
        .map((r) => {
          let cols = [].concat(r.columns || []);
          if (removeFields?.length) cols = cols.filter((c) => !removeFields.includes(c));
          if (addFields?.length) for (const f of addFields) if (!cols.includes(f)) cols.push(f);
          return { ...r, columns: cols };
        });
      if (!payloads.length) continue;
      const res = await conn.metadata.update('ListView', payloads);
      (Array.isArray(res) ? res : [res]).forEach((r, i) =>
        results.push({ fullName: payloads[i].fullName, success: !!r.success, errors: errStr(r) })
      );
    }
    return results;
  });
}

/** Report of dependent picklists (controlling field + valid-for mapping). */
async function picklistDependencies(org, object) {
  return runWithConn(org, async (conn) => {
    const d = await conn.sobject(object).describe();
    return (d.fields || [])
      .filter((f) => f.dependentPicklist && f.controllerName)
      .map((f) => ({
        field: f.name,
        label: f.label,
        controlledBy: f.controllerName,
        values: (f.picklistValues || []).filter((p) => p.active).map((p) => p.value),
      }));
  });
}

/** Duplicate a custom field under a new name (optionally onto another object). */
async function cloneFieldInOrg(org, sourceFullName, newName, targetObject) {
  return runWithConn(org, async (conn) => {
    const md = await conn.metadata.read('CustomField', sourceFullName);
    const rec = Array.isArray(md) ? md[0] : md;
    if (!rec || !rec.fullName) throw new Error(`${sourceFullName} not found`);
    const obj = targetObject || sourceFullName.split('.')[0];
    const base = sanitizeApiName(newName);
    const clone = { ...rec, fullName: `${obj}.${base}__c`, label: newName };
    const res = await conn.metadata.create('CustomField', clone);
    const r = Array.isArray(res) ? res[0] : res;
    if (!r || !r.success) throw new Error(errStr(r) || 'Clone failed');
    return { success: true, fullName: r.fullName };
  });
}

/** Update a record type's label / description / active flag. */
async function updateRecordType(org, fullName, changes) {
  return runWithConn(org, async (conn) => {
    const md = await conn.metadata.read('RecordType', fullName);
    const rec = Array.isArray(md) ? md[0] : md;
    if (!rec || !rec.fullName) throw new Error(`${fullName} not found`);
    if (changes.label != null && changes.label !== '') rec.label = changes.label;
    if (changes.description != null) rec.description = changes.description;
    if (changes.active != null) rec.active = !!changes.active;
    const res = await conn.metadata.update('RecordType', rec);
    const r = Array.isArray(res) ? res[0] : res;
    if (!r || !r.success) throw new Error(errStr(r) || 'Update failed');
    return { success: true, fullName: r.fullName };
  });
}

/** Add fields (columns) to a report type's first section. */
async function addReportTypeColumns(org, reportType, table, fields) {
  return runWithConn(org, async (conn) => {
    const md = await conn.metadata.read('ReportType', reportType);
    const rec = Array.isArray(md) ? md[0] : md;
    if (!rec || !rec.fullName) throw new Error(`${reportType} not found`);
    const sections = [].concat(rec.sections || []);
    if (!sections.length) sections.push({ masterLabel: 'Fields', columns: [] });
    const sec = sections[0];
    sec.columns = [].concat(sec.columns || []);
    for (const f of fields) {
      if (!sec.columns.some((c) => c.field === f && c.table === table)) {
        sec.columns.push({ field: f, table, checkedByDefault: false });
      }
    }
    rec.sections = sections;
    const res = await conn.metadata.update('ReportType', rec);
    const r = Array.isArray(res) ? res[0] : res;
    if (!r || !r.success) throw new Error(errStr(r) || 'Update failed');
    return { success: true, fullName: r.fullName };
  });
}

/**
 * Duplicate a custom object under a new name, in the same org. Scalar fields go
 * in the object create; relationship fields (Lookup/Master-Detail) are created
 * separately with a UNIQUE relationship name (a clone can't reuse the source's
 * relationship name on the same parent). Returns per-item results.
 */
async function cloneObjectInOrg(org, sourceObj, newName) {
  return runWithConn(org, async (conn) => {
    const md = await conn.metadata.read('CustomObject', sourceObj);
    const rec = Array.isArray(md) ? md[0] : md;
    if (!rec || !rec.fullName) throw new Error(`${sourceObj} not found`);
    const base = sanitizeApiName(newName);
    const newApi = `${base}__c`;
    const relTypes = ['Lookup', 'MasterDetail', 'Hierarchy'];
    const allFields = [].concat(rec.fields || []);
    const scalar = allFields.filter((f) => !relTypes.includes(f.type));
    const rels = allFields.filter((f) => relTypes.includes(f.type));

    const results = { object: [], fields: [] };

    const clone = {
      ...rec,
      fullName: newApi,
      label: newName,
      pluralLabel: `${newName}s`,
      nameField: { type: 'Text', label: `${newName} Name` },
      deploymentStatus: rec.deploymentStatus || 'Deployed',
      sharingModel: rec.sharingModel || 'ReadWrite',
      fields: scalar,
    };
    const objRes = await conn.metadata.create('CustomObject', clone);
    const or = Array.isArray(objRes) ? objRes[0] : objRes;
    results.object.push({ fullName: newApi, success: !!or.success, errors: errStr(or) });
    if (!or.success) return results;

    // Relationship fields: unique relationship name so they don't clash on the parent.
    const relPayloads = rels.map((f) => {
      const relBase = sanitizeApiName(`${base}_${(f.relationshipName || f.fullName || 'rel').replace(/__c$/i, '')}`).slice(0, 40);
      return { ...f, fullName: `${newApi}.${f.fullName}`, relationshipName: relBase, relationshipLabel: f.relationshipLabel || relBase };
    });
    for (const group of chunk(relPayloads, 10)) {
      const res = await conn.metadata.create('CustomField', group);
      (Array.isArray(res) ? res : [res]).forEach((r, i) =>
        results.fields.push({ fullName: group[i].fullName, success: !!r.success, errors: errStr(r) })
      );
    }
    return results;
  });
}

/** Toggle a workflow rule active/inactive. */
async function updateWorkflowActive(org, fullName, active) {
  return runWithConn(org, async (conn) => {
    const md = await conn.metadata.read('WorkflowRule', fullName);
    const rec = Array.isArray(md) ? md[0] : md;
    if (!rec || !rec.fullName) throw new Error(`${fullName} not found`);
    rec.active = !!active;
    const res = await conn.metadata.update('WorkflowRule', rec);
    const r = Array.isArray(res) ? res[0] : res;
    if (!r || !r.success) throw new Error(errStr(r) || 'Update failed');
    return { success: true, fullName: r.fullName };
  });
}

/** Field usage: % of records where each custom field is populated. */
async function fieldUsage(org, object) {
  return runWithConn(org, async (conn) => {
    const total = (await conn.query(`SELECT COUNT() FROM ${object}`)).totalSize;
    const d = await conn.sobject(object).describe();
    const fields = (d.fields || []).filter((f) => f.custom).slice(0, 150); // cap: one query per field
    const out = [];
    for (const f of fields) {
      let populated = null;
      try {
        populated = (await conn.query(`SELECT COUNT() FROM ${object} WHERE ${f.name} != null`)).totalSize;
      } catch {
        populated = null; // some field types can't be filtered
      }
      out.push({
        field: f.name,
        label: f.label,
        type: f.type,
        populated,
        percent: total && populated != null ? Math.round((populated / total) * 1000) / 10 : null,
      });
    }
    return { total, fields: out };
  });
}

/** Search unconverted leads. */
async function searchLeads(org, q) {
  return runWithConn(org, async (conn) => {
    const where = q ? `AND (Name LIKE '%${escapeSoql(q)}%' OR Company LIKE '%${escapeSoql(q)}%')` : '';
    const recs = await queryAll(
      conn,
      `SELECT Id, Name, Company, Status FROM Lead WHERE IsConverted = false ${where} ORDER BY CreatedDate DESC LIMIT 200`
    );
    return recs.map((r) => ({ id: r.Id, name: r.Name, company: r.Company, status: r.Status }));
  });
}

/** Bulk-convert leads via the standard leadConvert action. */
async function convertLeads(org, leadIds, convertedStatus) {
  return runWithConn(org, async (conn) => {
    let status = convertedStatus;
    if (!status) {
      const s = await conn.query(`SELECT MasterLabel FROM LeadStatus WHERE IsConverted = true LIMIT 1`);
      status = s.records && s.records[0] && s.records[0].MasterLabel;
    }
    if (!status) throw new Error('No "converted" lead status found in this org');
    const version = org.apiVersion || '60.0';
    const inputs = leadIds.map((id) => ({ leadId: id, convertedStatus: status }));
    const res = await conn.requestPost(`/services/data/v${version}/actions/standard/leadConvert`, { inputs });
    const arr = Array.isArray(res) ? res : [res];
    return arr.map((r, i) => ({
      leadId: leadIds[i],
      success: !!r.isSuccess,
      errors: (r.errors || []).map((e) => e.message || e.statusCode).join('; '),
    }));
  });
}

/** Best-effort resolution of a component's Tooling Id (for reverse dependency queries). */
async function resolveComponentId(conn, type, name) {
  try {
    if (['ApexClass', 'ApexTrigger', 'ApexPage', 'ApexComponent'].includes(type)) {
      const r = await conn.tooling.query(`SELECT Id FROM ${type} WHERE Name = '${escapeSoql(name)}'`);
      return (r.records && r.records[0] && r.records[0].Id) || null;
    }
    if (type === 'CustomObject') {
      const r = await conn.tooling.query(`SELECT Id FROM CustomObject WHERE DeveloperName = '${escapeSoql(name.replace(/__c$/i, ''))}'`);
      return (r.records && r.records[0] && r.records[0].Id) || null;
    }
    if (type === 'CustomField' && name.includes('.')) {
      const [obj, fld] = name.split('.');
      let tableEnumOrId = obj;
      if (/__c$/i.test(obj)) {
        const co = await conn.tooling.query(`SELECT Id FROM CustomObject WHERE DeveloperName = '${escapeSoql(obj.replace(/__c$/i, ''))}'`);
        if (co.records && co.records.length) tableEnumOrId = co.records[0].Id;
      }
      const cf = await conn.tooling.query(
        `SELECT Id FROM CustomField WHERE DeveloperName = '${escapeSoql(fld.replace(/__c$/i, ''))}' AND TableEnumOrId = '${escapeSoql(tableEnumOrId)}'`
      );
      return (cf.records && cf.records[0] && cf.records[0].Id) || null;
    }
  } catch {
    /* ignore */
  }
  return null;
}

/** Dependencies of a component: what it uses (forward) and what uses it (impact). */
async function dependencies(org, type, name) {
  return runWithConn(org, async (conn) => {
    const out = { uses: [], usedBy: [], errors: [] };
    let compId = null;
    try {
      const fwd = await conn.tooling.query(
        `SELECT MetadataComponentId, RefMetadataComponentName, RefMetadataComponentType FROM MetadataComponentDependency ` +
          `WHERE MetadataComponentName = '${escapeSoql(name)}' AND MetadataComponentType = '${escapeSoql(type)}'`
      );
      const seen = new Set();
      (fwd.records || []).forEach((r) => {
        compId = compId || r.MetadataComponentId;
        const k = `${r.RefMetadataComponentType}:${r.RefMetadataComponentName}`;
        if (!seen.has(k)) {
          seen.add(k);
          out.uses.push({ name: r.RefMetadataComponentName, type: r.RefMetadataComponentType });
        }
      });
    } catch (e) {
      out.errors.push(`uses: ${e.message}`);
    }

    const id = compId || (await resolveComponentId(conn, type, name));
    if (id) {
      try {
        const rev = await conn.tooling.query(
          `SELECT MetadataComponentName, MetadataComponentType FROM MetadataComponentDependency WHERE RefMetadataComponentId = '${id}'`
        );
        const seen = new Set();
        (rev.records || []).forEach((r) => {
          const k = `${r.MetadataComponentType}:${r.MetadataComponentName}`;
          if (!seen.has(k)) {
            seen.add(k);
            out.usedBy.push({ name: r.MetadataComponentName, type: r.MetadataComponentType });
          }
        });
      } catch (e) {
        out.errors.push(`impact: ${e.message}`);
      }
    } else {
      out.errors.push('Could not resolve the component Id — impact (what uses it) is unavailable for this type.');
    }
    return out;
  });
}

/** List the org's custom settings (sObjects flagged customSetting). */
async function listCustomSettings(org) {
  return runWithConn(org, async (conn) => {
    const g = await conn.describeGlobal();
    return (g.sobjects || [])
      .filter((s) => s.customSetting)
      .map((s) => ({ name: s.name, label: s.label }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });
}

/**
 * Copy a custom setting's DATA (records) from source to target. List settings
 * sync by Name (insert new / update existing). Hierarchy settings copy only the
 * ORG-DEFAULT row (user/profile-level rows can't be mapped across orgs).
 */
async function copyCustomSettingData(sourceOrg, targetOrg, name) {
  const src = await runWithConn(sourceOrg, async (conn) => {
    const d = await conn.sobject(name).describe();
    const fields = d.fields || [];
    const isHierarchy = fields.some((f) => f.name === 'SetupOwnerId');
    const copyFields = fields.filter((f) => f.createable && f.name !== 'SetupOwnerId').map((f) => f.name);
    const sel = [...new Set(['Id', ...copyFields, isHierarchy ? 'SetupOwnerId' : 'Name'])];
    let rows = await queryAll(conn, `SELECT ${sel.join(', ')} FROM ${name}`);
    if (isHierarchy) rows = rows.filter((r) => String(r.SetupOwnerId || '').startsWith('00D')); // org-default only
    return { isHierarchy, copyFields, rows };
  });

  return runWithConn(targetOrg, async (conn) => {
    const result = { type: src.isHierarchy ? 'Hierarchy' : 'List', total: src.rows.length, inserted: 0, updated: 0, skipped: 0, errors: [] };
    const clean = (row) => {
      const rec = {};
      src.copyFields.forEach((f) => {
        if (row[f] !== undefined && row[f] !== null) rec[f] = row[f];
      });
      return rec;
    };

    if (src.isHierarchy) {
      if (!src.rows.length) {
        result.skipped += 1;
        return result;
      }
      const orgId = (await conn.query('SELECT Id FROM Organization LIMIT 1')).records[0].Id;
      const existing = (await queryAll(conn, `SELECT Id FROM ${name} WHERE SetupOwnerId = '${orgId}'`))[0];
      const rec = clean(src.rows[0]);
      let r;
      if (existing) {
        rec.Id = existing.Id;
        r = await conn.sobject(name).update(rec);
        r.success ? (result.updated += 1) : result.errors.push(errStr(r));
      } else {
        rec.SetupOwnerId = orgId;
        r = await conn.sobject(name).create(rec);
        r.success ? (result.inserted += 1) : result.errors.push(errStr(r));
      }
      return result;
    }

    const targetRows = await queryAll(conn, `SELECT Id, Name FROM ${name}`);
    const byName = new Map(targetRows.map((r) => [r.Name, r.Id]));
    const ins = [];
    const upd = [];
    for (const row of src.rows) {
      const rec = clean(row);
      rec.Name = row.Name;
      if (byName.has(row.Name)) {
        rec.Id = byName.get(row.Name);
        upd.push(rec);
      } else ins.push(rec);
    }
    for (const g of chunk(ins, 200)) {
      [].concat(await conn.sobject(name).create(g)).forEach((r) => (r.success ? (result.inserted += 1) : result.errors.push(errStr(r))));
    }
    for (const g of chunk(upd, 200)) {
      [].concat(await conn.sobject(name).update(g)).forEach((r) => (r.success ? (result.updated += 1) : result.errors.push(errStr(r))));
    }
    return result;
  });
}

/** Global search: find a term across Apex/Trigger/VF source (with a snippet). */
async function globalSearch(org, term) {
  return runWithConn(org, async (conn) => {
    const t = String(term || '');
    const lower = t.toLowerCase();
    const hits = [];
    for (const [sobject, field] of [
      ['ApexClass', 'Body'],
      ['ApexTrigger', 'Body'],
      ['ApexPage', 'Markup'],
      ['ApexComponent', 'Markup'],
    ]) {
      try {
        const recs = await toolingQueryAll(conn, `SELECT Name, ${field} FROM ${sobject}`);
        for (const r of recs) {
          const body = r[field] || '';
          const idx = body.toLowerCase().indexOf(lower);
          if (idx >= 0) {
            const start = Math.max(0, idx - 45);
            const snippet = body.slice(start, idx + t.length + 45).replace(/\s+/g, ' ').trim();
            hits.push({ type: sobject, name: r.Name, snippet: `…${snippet}…` });
          }
        }
      } catch {
        /* ignore per-type failures */
      }
    }
    return hits;
  });
}

/** Org health findings: security/governance/docs/data issues (best-effort). */
async function orgHealthFindings(org, object) {
  return runWithConn(org, async (conn) => {
    const findings = [];
    const add = (severity, category, item, detail) => findings.push({ severity, category, item, detail });

    try {
      const r = await conn.tooling.query(
        `SELECT ValidationName, EntityDefinition.QualifiedApiName FROM ValidationRule WHERE Active = false`
      );
      (r.records || []).forEach((v) =>
        add('low', 'Automation', `${v.EntityDefinition && v.EntityDefinition.QualifiedApiName}.${v.ValidationName}`, 'Inactive validation rule')
      );
    } catch {
      /* ignore */
    }
    try {
      const r = await queryAll(conn, `SELECT Label FROM PermissionSet WHERE IsOwnedByProfile = false AND PermissionsModifyAllData = true`);
      r.forEach((p) => add('high', 'Security', p.Label, 'Permission set grants Modify All Data'));
    } catch {
      /* ignore */
    }
    try {
      const ps = await queryAll(conn, `SELECT Id, Label FROM PermissionSet WHERE IsOwnedByProfile = false`);
      const asg = await queryAll(conn, `SELECT PermissionSetId FROM PermissionSetAssignment`);
      const assigned = new Set(asg.map((a) => a.PermissionSetId));
      ps.filter((p) => !assigned.has(p.Id)).forEach((p) => add('medium', 'Governance', p.Label, 'Permission set has no assignments'));
    } catch {
      /* ignore */
    }

    if (object) {
      try {
        const d = await conn.sobject(object).describe();
        const custom = (d.fields || []).filter((f) => f.custom);
        custom.filter((f) => !f.inlineHelpText).forEach((f) => add('low', 'Docs', `${object}.${f.name}`, 'Custom field missing help text'));
        const total = (await conn.query(`SELECT COUNT() FROM ${object}`)).totalSize;
        if (total > 0) {
          for (const f of custom.slice(0, 150)) {
            try {
              const c = (await conn.query(`SELECT COUNT() FROM ${object} WHERE ${f.name} != null`)).totalSize;
              if (c === 0) add('medium', 'Data', `${object}.${f.name}`, `Unused: 0 of ${total} records populated`);
            } catch {
              /* some field types can't be filtered */
            }
          }
        }
      } catch (e) {
        add('low', 'Info', object, `Could not scan object: ${e.message}`);
      }
    }
    return findings;
  });
}

/** Run a single read-only SOQL query (SELECT only) and return sanitized rows. */
async function runReadOnlyQuery(org, soql, max = 200) {
  const q = String(soql || '').trim().replace(/;+\s*$/, '');
  if (!/^select\s/i.test(q)) throw new Error('Only SELECT (read-only) SOQL is allowed.');
  if (/;/.test(q)) throw new Error('Multiple statements are not allowed.');
  return runWithConn(org, async (conn) => {
    const strip = (v) => {
      if (Array.isArray(v)) return v.map(strip);
      if (v && typeof v === 'object') {
        const o = {};
        for (const [k, val] of Object.entries(v)) {
          if (k === 'attributes') continue;
          o[k] = strip(val);
        }
        return o;
      }
      return v;
    };
    const res = await conn.query(q);
    const records = (res.records || []).slice(0, max).map(strip);
    return { totalSize: res.totalSize, returned: records.length, done: res.done, records };
  });
}

/** Write a description + inline help text onto existing custom fields. */
async function applyFieldDocs(org, items) {
  return runWithConn(org, async (conn) => {
    const results = [];
    const list = (items || []).filter((it) => it && it.fullName);
    for (const group of chunk(list, 10)) {
      const read = await conn.metadata.read('CustomField', group.map((g) => g.fullName));
      const existing = Array.isArray(read) ? read : [read];
      const byName = new Map(existing.filter((r) => r && r.fullName).map((r) => [r.fullName, r]));
      const payloads = [];
      for (const it of group) {
        const cur = byName.get(it.fullName);
        if (!cur) {
          results.push({ fullName: it.fullName, success: false, errors: 'Field not found in this org' });
          continue;
        }
        if (it.description != null && it.description !== '') cur.description = it.description;
        if (it.helpText != null && it.helpText !== '') cur.inlineHelpText = it.helpText;
        payloads.push(cur);
      }
      if (!payloads.length) continue;
      const res = await conn.metadata.update('CustomField', payloads);
      (Array.isArray(res) ? res : [res]).forEach((r, i) =>
        results.push({ fullName: payloads[i].fullName, success: !!r.success, errors: errStr(r) })
      );
    }
    return results;
  });
}

/** Retrieve selected components from an org as a package zip (base64). */
async function retrievePackageZip(org, members) {
  return runWithConn(org, async (conn) => {
    conn.metadata.pollTimeout = 300000;
    conn.metadata.pollInterval = 3000;
    const byType = {};
    members.forEach((m) => {
      (byType[m.type] = byType[m.type] || []).push(m.fullName);
    });
    const types = Object.entries(byType).map(([name, mem]) => ({ name, members: mem }));
    const version = org.apiVersion || '60.0';
    const res = await conn.metadata
      .retrieve({ apiVersion: parseFloat(version) || 60, singlePackage: true, unpackaged: { types, version } })
      .complete();
    if (!res.zipFile) throw new Error('Retrieve returned no package (check the component names).');
    return res.zipFile;
  });
}

/** Deploy a package zip (base64) to an org; returns a summarized DeployResult. */
async function deployPackageZip(org, zipBase64, opts) {
  return runWithConn(org, async (conn) => {
    conn.metadata.pollTimeout = 600000;
    conn.metadata.pollInterval = 4000;
    const r = await conn.metadata
      .deploy(zipBase64, {
        checkOnly: !!opts.checkOnly,
        rollbackOnError: true,
        singlePackage: true,
        testLevel: opts.testLevel || 'NoTestRun',
      })
      .complete(true);
    const details = r.details || {};
    const compFail = [].concat(details.componentFailures || []).filter(Boolean);
    const testFail = [].concat((details.runTestResult && details.runTestResult.failures) || []).filter(Boolean);
    return {
      id: r.id,
      success: r.success,
      status: r.status,
      checkOnly: r.checkOnly,
      componentsDeployed: Number(r.numberComponentsDeployed || 0),
      componentsTotal: Number(r.numberComponentsTotal || 0),
      componentErrors: Number(r.numberComponentErrors || 0),
      testsCompleted: Number(r.numberTestsCompleted || 0),
      testErrors: Number(r.numberTestErrors || 0),
      componentFailures: compFail.map((f) => ({ name: f.fullName || f.name, type: f.componentType, problem: f.problem, line: f.lineNumber })),
      testFailures: testFail.map((f) => ({ name: `${f.name}.${f.methodName}`, message: f.message })),
    };
  });
}

/** Retrieve from source then deploy to target (one transaction, rollback on error). */
async function deployPackage(sourceOrg, targetOrg, members, opts) {
  const zip = await retrievePackageZip(sourceOrg, members);
  return deployPackageZip(targetOrg, zip, opts || {});
}

/** Whether the org is a sandbox (used to guard writes to production). */
async function isSandbox(org) {
  return runWithConn(org, async (conn) => {
    const r = await conn.query('SELECT IsSandbox FROM Organization');
    return !!(r.records && r.records[0] && r.records[0].IsSandbox);
  });
}

/**
 * Clone one component from a source org to a target org via the Metadata API
 * upsert. Code types are sent as base64 content; declarative types are sent as
 * the parsed metadata object read from the source.
 */
async function deployComponent(sourceOrg, targetOrg, type, fullName) {
  const payloadSrc = await runWithConn(sourceOrg, async (conn) => {
    if (CODE_TYPES[type]) {
      const { sobject, field } = CODE_TYPES[type];
      const r = await conn.tooling.query(
        `SELECT ${field} FROM ${sobject} WHERE Name = '${escapeSoql(fullName)}'`
      );
      if (!r.records || !r.records.length) throw new Error(`${fullName} not found in source org`);
      return { code: r.records[0][field] || '' };
    }
    const md = await conn.metadata.read(type, fullName);
    const rec = Array.isArray(md) ? md[0] : md;
    if (!rec || !rec.fullName) throw new Error(`${fullName} not found in source org`);
    return { md: rec };
  });

  return runWithConn(targetOrg, async (conn) => {
    let payload;
    if (payloadSrc.code != null) {
      payload = {
        fullName,
        content: Buffer.from(payloadSrc.code, 'utf8').toString('base64'),
        apiVersion: parseFloat(targetOrg.apiVersion) || 60.0,
      };
      if (type === 'ApexClass' || type === 'ApexTrigger') payload.status = 'Active';
    } else {
      payload = payloadSrc.md;
    }
    const res = await conn.metadata.upsert(type, payload);
    const r = Array.isArray(res) ? res[0] : res;
    if (!r || !r.success) {
      const errs = []
        .concat((r && r.errors) || [])
        .map((e) => e.message || e.statusCode)
        .join('; ');
      throw new Error(errs || 'Deploy failed');
    }
    return { success: true, created: r.created, fullName: r.fullName };
  });
}

/**
 * Approximate "where used" for a field: combines the Dependency API (broad
 * coverage), field-level security, and an Apex body text search. Each source is
 * independent so one failing doesn't sink the others.
 */
async function toolingQueryAll(conn, soql) {
  let res = await conn.tooling.query(soql);
  const records = [...(res.records || [])];
  while (!res.done && res.nextRecordsUrl) {
    res = await conn.tooling.queryMore(res.nextRecordsUrl);
    records.push(...(res.records || []));
  }
  return records;
}

async function whereUsed(org, objectName, fieldName) {
  return runWithConn(org, async (conn) => {
    const out = { dependencies: [], fieldPermissions: [], apex: [], errors: [] };
    const full = `${objectName}.${fieldName}`;

    // The Dependency API can only filter by RefMetadataComponentId, so resolve
    // the field's durable Id first (via the Tooling CustomField object).
    let fieldId = null;
    try {
      const dev = fieldName.replace(/__c$/i, '');
      let tableEnumOrId = objectName;
      if (/__c$/i.test(objectName)) {
        const objDev = objectName.replace(/__c$/i, '');
        const co = await conn.tooling.query(
          `SELECT Id FROM CustomObject WHERE DeveloperName = '${escapeSoql(objDev)}'`
        );
        if (co.records && co.records.length) tableEnumOrId = co.records[0].Id;
      }
      const cf = await conn.tooling.query(
        `SELECT Id FROM CustomField WHERE DeveloperName = '${escapeSoql(dev)}' ` +
          `AND TableEnumOrId = '${escapeSoql(tableEnumOrId)}'`
      );
      if (cf.records && cf.records.length) fieldId = cf.records[0].Id;
    } catch (e) {
      out.errors.push(`Field id lookup: ${e.message || e}`);
    }

    if (fieldId) {
      try {
        const dep = await conn.tooling.query(
          `SELECT MetadataComponentName, MetadataComponentType FROM MetadataComponentDependency ` +
            `WHERE RefMetadataComponentId = '${fieldId}'`
        );
        out.dependencies = (dep.records || []).map((r) => ({
          name: r.MetadataComponentName,
          type: r.MetadataComponentType,
        }));
      } catch (e) {
        out.errors.push(`Dependencies: ${e.message || e}`);
      }
    } else {
      out.errors.push('Dependencies: could not resolve the field Id (standard field, or lookup failed).');
    }

    try {
      const fp = await conn.query(
        `SELECT Parent.Label, Parent.Type, PermissionsRead, PermissionsEdit ` +
          `FROM FieldPermissions WHERE Field = '${escapeSoql(full)}'`
      );
      out.fieldPermissions = (fp.records || []).map((r) => ({
        name: r.Parent && r.Parent.Label,
        type: (r.Parent && r.Parent.Type) || '',
        read: r.PermissionsRead,
        edit: r.PermissionsEdit,
      }));
    } catch (e) {
      out.errors.push(`Field permissions: ${e.message || e}`);
    }

    // ApexClass/Trigger Body cannot be filtered in SOQL, so fetch and scan.
    try {
      const hits = [];
      for (const sobject of ['ApexClass', 'ApexTrigger']) {
        const recs = await toolingQueryAll(conn, `SELECT Name, Body FROM ${sobject}`);
        for (const r of recs) {
          if (r.Body && r.Body.includes(fieldName)) hits.push({ name: r.Name, type: sobject });
        }
      }
      out.apex = hits;
    } catch (e) {
      out.errors.push(`Apex: ${e.message || e}`);
    }

    return out;
  });
}

module.exports = {
  getConnection,
  verifyOrg,
  describeTypes,
  listComponents,
  fetchComponent,
  fetchMany,
  describeObjects,
  describeObjectFields,
  whereUsed,
  isSandbox,
  deployComponent,
  deployMany,
  deleteComponents,
  createFields,
  createObject,
  updateFieldPermissions,
  bulkFieldPermissions,
  listPermissionParents,
  fieldPermissionsReport,
  searchUsers,
  userAccess,
  profileToPermSet,
  permSetToProfile,
  deploySchema,
  bulkUpdateFields,
  upsertValidationRule,
  readValidationRule,
  readListViewColumns,
  updateListViewColumns,
  picklistDependencies,
  cloneFieldInOrg,
  updateRecordType,
  addReportTypeColumns,
  cloneObjectInOrg,
  updateWorkflowActive,
  fieldUsage,
  searchLeads,
  convertLeads,
  deployPackage,
  orgHealthFindings,
  globalSearch,
  dependencies,
  listCustomSettings,
  copyCustomSettingData,
  escapeSoql,
  runWithConn,
  runReadOnlyQuery,
  applyFieldDocs,
  CODE_TYPES,
};
