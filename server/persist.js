const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/**
 * Persists the org list across restarts. Manual session IDs are encrypted at
 * rest with AES-256-GCM using a locally-generated key. CLI-sourced orgs do NOT
 * store a token at all — it's re-fetched from the Salesforce CLI on demand.
 *
 * Note: the key lives next to the data (chmod 600), so this protects against
 * casual disk inspection, not a determined attacker with filesystem access.
 */
const DATA_DIR = path.join(__dirname, '.data');
const ORGS_FILE = path.join(DATA_DIR, 'orgs.json');
const KEY_FILE = path.join(DATA_DIR, '.key');

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
}

function getKey() {
  ensureDir();
  if (fs.existsSync(KEY_FILE)) return Buffer.from(fs.readFileSync(KEY_FILE, 'utf8').trim(), 'hex');
  const key = crypto.randomBytes(32);
  fs.writeFileSync(KEY_FILE, key.toString('hex'), { mode: 0o600 });
  return key;
}

function encrypt(text) {
  if (!text) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const enc = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return [iv.toString('hex'), cipher.getAuthTag().toString('hex'), enc.toString('hex')].join(':');
}

function decrypt(payload) {
  if (!payload) return '';
  try {
    const [ivh, tagh, ench] = payload.split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), Buffer.from(ivh, 'hex'));
    decipher.setAuthTag(Buffer.from(tagh, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(ench, 'hex')), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function load() {
  try {
    if (!fs.existsSync(ORGS_FILE)) return [];
    const raw = JSON.parse(fs.readFileSync(ORGS_FILE, 'utf8'));
    return raw.map(({ encSession, ...rest }) => ({
      ...rest,
      // CLI tokens are re-acquired lazily; manual tokens are decrypted.
      sessionId: rest.source === 'cli' ? '' : decrypt(encSession),
    }));
  } catch {
    return [];
  }
}

function save(orgs) {
  try {
    ensureDir();
    const serial = orgs.map(({ sessionId, ...rest }) => ({
      ...rest,
      encSession: rest.source === 'cli' ? null : encrypt(sessionId),
    }));
    fs.writeFileSync(ORGS_FILE, JSON.stringify(serial, null, 2), { mode: 0o600 });
  } catch (e) {
    console.error('Failed to persist orgs:', e.message);
  }
}

module.exports = { load, save, DATA_DIR };
