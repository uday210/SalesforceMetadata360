const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR } = require('./persist');
const store = require('./store');
const sf = require('./sf');
const snapshots = require('./snapshots');

/**
 * Lightweight interval scheduler for backup + drift-detection jobs. Persists to
 * .data/schedules.json and runs each enabled job every `intervalHours` via
 * setInterval. Good enough for a local single-user tool (not wall-clock cron).
 */
const FILE = path.join(DATA_DIR, 'schedules.json');
let schedules = load();
const timers = {};
const hash = (c) => crypto.createHash('sha1').update(c || '').digest('hex');

function load() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return [];
  }
}
function save() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(schedules, null, 2), { mode: 0o600 });
  } catch (e) {
    console.error('schedule save failed:', e.message);
  }
}

function list() {
  return schedules;
}

function create(def) {
  const s = {
    id: crypto.randomUUID(),
    type: def.type === 'drift' ? 'drift' : 'backup',
    orgId: def.orgId || null,
    targetOrgId: def.targetOrgId || null,
    metadataTypes: Array.isArray(def.metadataTypes) ? def.metadataTypes : [],
    intervalHours: Math.max(1, Number(def.intervalHours) || 24),
    enabled: true,
    createdAt: new Date().toISOString(),
    lastRun: null,
    history: [],
  };
  schedules.push(s);
  save();
  arm(s);
  return s;
}

function remove(id) {
  disarm(id);
  schedules = schedules.filter((s) => s.id !== id);
  save();
}

function toggle(id) {
  const s = schedules.find((x) => x.id === id);
  if (!s) return null;
  s.enabled = !s.enabled;
  save();
  if (s.enabled) arm(s);
  else disarm(id);
  return s;
}

async function runNow(id) {
  const s = schedules.find((x) => x.id === id);
  if (!s) return null;
  await runJob(s);
  save();
  return s;
}

function armAll() {
  schedules.forEach((s) => s.enabled && arm(s));
}
function arm(s) {
  disarm(s.id);
  timers[s.id] = setInterval(() => runJob(s).then(save).catch(() => {}), s.intervalHours * 3600 * 1000);
}
function disarm(id) {
  if (timers[id]) {
    clearInterval(timers[id]);
    delete timers[id];
  }
}

async function runJob(s) {
  const at = new Date().toISOString();
  let result;
  try {
    if (s.type === 'backup') {
      const org = store.getOrg(s.orgId);
      if (!org) throw new Error('backup org not found');
      let count = 0;
      for (const type of s.metadataTypes) {
        const names = await sf.listComponents(org, type);
        const map = names.length ? await sf.fetchMany(org, type, names) : new Map();
        const components = {};
        for (const [fn, cell] of map) if (cell.present) components[fn] = { hash: hash(cell.content), content: cell.content };
        snapshots.write({
          id: snapshots.newId(),
          label: `auto · ${org.label} · ${type} · ${at.slice(0, 10)}`,
          orgId: org.id,
          orgLabel: org.label,
          type,
          createdAt: at,
          components,
        });
        count += Object.keys(components).length;
      }
      result = { ok: true, alert: false, summary: `Backed up ${s.metadataTypes.length} type(s), ${count} components` };
    } else {
      const base = store.getBaseOrg();
      const target = store.getOrg(s.targetOrgId);
      if (!base || !target) throw new Error('base or target org not found');
      let drift = 0;
      const parts = [];
      for (const type of s.metadataTypes) {
        const [bn, tn] = await Promise.all([sf.listComponents(base, type), sf.listComponents(target, type)]);
        const union = [...new Set([...bn, ...tn])];
        const [bm, tm] = await Promise.all([
          union.length ? sf.fetchMany(base, type, union) : new Map(),
          union.length ? sf.fetchMany(target, type, union) : new Map(),
        ]);
        let differ = 0;
        let missing = 0;
        let extra = 0;
        for (const fn of union) {
          const b = bm.get(fn);
          const t = tm.get(fn);
          const bp = b && b.present;
          const tp = t && t.present;
          if (bp && !tp) missing += 1;
          else if (!bp && tp) extra += 1;
          else if (bp && tp && hash(b.content) !== hash(t.content)) differ += 1;
        }
        const d = differ + missing + extra;
        drift += d;
        if (d) parts.push(`${type}: ≠${differ} ✗${missing} +${extra}`);
      }
      result = {
        ok: true,
        alert: drift > 0,
        summary: drift > 0 ? `Drift vs ${target.label}: ${parts.join(' · ')}` : `No drift vs ${target.label}`,
      };
    }
  } catch (e) {
    result = { ok: false, alert: false, summary: e.message };
  }
  s.lastRun = at;
  s.history = [{ at, ...result }, ...(s.history || [])].slice(0, 20);
  return s;
}

module.exports = { list, create, remove, toggle, runNow, armAll };
