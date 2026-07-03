const crypto = require('crypto');
const persist = require('./persist');

/**
 * Org registry, persisted across restarts via ./persist (manual session IDs
 * encrypted at rest; CLI tokens re-fetched on demand).
 *
 * Org shape: { id, label, instanceUrl, sessionId, apiVersion, source, cliUsername, isBase }
 */
let orgs = persist.load();

function flush() {
  persist.save(orgs);
}

function normalizeInstanceUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function publicView(org) {
  // Never leak the session id to the client.
  const { sessionId, ...rest } = org;
  return rest;
}

function listOrgs() {
  return orgs.map(publicView);
}

function getOrg(id) {
  return orgs.find((o) => o.id === id) || null;
}

function getBaseOrg() {
  return orgs.find((o) => o.isBase) || null;
}

function addOrg({ label, instanceUrl, sessionId, apiVersion, source, cliUsername }) {
  const org = {
    id: crypto.randomUUID(),
    label: (label || '').trim() || normalizeInstanceUrl(instanceUrl),
    instanceUrl: normalizeInstanceUrl(instanceUrl),
    sessionId: String(sessionId || '').trim(),
    apiVersion: (apiVersion || '60.0').trim(),
    // 'manual' = pasted session id, 'cli' = imported from the Salesforce CLI
    // (token can be auto-refreshed).
    source: source === 'cli' ? 'cli' : 'manual',
    cliUsername: cliUsername || null,
    // First org added becomes the base by default.
    isBase: orgs.length === 0,
  };
  orgs.push(org);
  flush();
  return org;
}

function removeOrg(id) {
  const wasBase = getOrg(id)?.isBase;
  orgs = orgs.filter((o) => o.id !== id);
  // If we removed the base org, promote the first remaining org.
  if (wasBase && orgs.length > 0) orgs[0].isBase = true;
  flush();
}

function setBaseOrg(id) {
  let found = false;
  orgs.forEach((o) => {
    o.isBase = o.id === id;
    if (o.id === id) found = true;
  });
  if (found) flush();
  return found;
}

module.exports = {
  listOrgs,
  getOrg,
  getBaseOrg,
  addOrg,
  removeOrg,
  setBaseOrg,
  publicView,
};
