const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR } = require('./persist');

/**
 * Snapshots capture an org's metadata (for one type) at a point in time so the
 * org's current state can later be compared against it — i.e. drift over time.
 * Stored as one JSON file per snapshot under .data/snapshots/.
 */
const SNAP_DIR = path.join(DATA_DIR, 'snapshots');

function ensure() {
  if (!fs.existsSync(SNAP_DIR)) fs.mkdirSync(SNAP_DIR, { recursive: true, mode: 0o700 });
}
const file = (id) => path.join(SNAP_DIR, `${id}.json`);

function summary(s) {
  return {
    id: s.id,
    label: s.label,
    orgLabel: s.orgLabel,
    type: s.type,
    createdAt: s.createdAt,
    count: Object.keys(s.components || {}).length,
  };
}

function list() {
  ensure();
  return fs
    .readdirSync(SNAP_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      try {
        return summary(JSON.parse(fs.readFileSync(path.join(SNAP_DIR, f), 'utf8')));
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function read(id) {
  try {
    return JSON.parse(fs.readFileSync(file(id), 'utf8'));
  } catch {
    return null;
  }
}

function write(snap) {
  ensure();
  fs.writeFileSync(file(snap.id), JSON.stringify(snap), { mode: 0o600 });
}

function remove(id) {
  try {
    fs.unlinkSync(file(id));
  } catch {
    /* already gone */
  }
}

module.exports = { list, read, write, remove, summary, newId: () => crypto.randomUUID() };
