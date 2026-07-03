const { execFile } = require('child_process');

/**
 * Thin wrapper around the Salesforce CLI so we can reuse orgs the developer has
 * already authorized (`sf org login ...`) instead of asking for session IDs.
 * Supports both the modern `sf` CLI and the legacy `sfdx` CLI.
 */

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      // The CLI prints JSON to stdout even on logical errors, so prefer parsing
      // stdout when we have it. A spawn failure (e.g. ENOENT) has no stdout.
      if (!stdout) {
        return reject(err || new Error(stderr || 'No output from CLI'));
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (e) {
        reject(new Error(stderr || stdout || e.message));
      }
    });
  });
}

/** Try each command variant in turn, skipping ones whose binary is missing. */
async function tryVariants(variants) {
  let lastErr;
  for (const [cmd, args] of variants) {
    try {
      return await run(cmd, args);
    } catch (e) {
      lastErr = e;
      // ENOENT => binary not installed; try the next variant.
    }
  }
  throw new Error(
    `Salesforce CLI not available or command failed (${lastErr?.message || 'unknown error'}). ` +
      `Install the "sf" CLI and run "sf org login web".`
  );
}

/** List every org the CLI knows about, deduped by username. */
async function listCliOrgs() {
  const json = await tryVariants([
    ['sf', ['org', 'list', '--json']],
    ['sfdx', ['force:org:list', '--json']],
  ]);
  const result = json.result || {};
  const buckets = ['nonScratchOrgs', 'scratchOrgs', 'sandboxes', 'devHubs', 'other'];
  const seen = new Map();
  for (const bucket of buckets) {
    for (const o of result[bucket] || []) {
      if (o && o.username && !seen.has(o.username)) {
        seen.set(o.username, {
          username: o.username,
          alias: o.alias || (Array.isArray(o.aliases) ? o.aliases.join(', ') : o.aliases) || '',
          instanceUrl: o.instanceUrl,
          connectedStatus: o.connectedStatus || o.status || '',
        });
      }
    }
  }
  return [...seen.values()];
}

/** Fetch a fresh access token + instance URL for one authorized org. */
async function getCliAuth(username) {
  const json = await tryVariants([
    ['sf', ['org', 'display', '--target-org', username, '--json']],
    ['sfdx', ['force:org:display', '-u', username, '--json']],
  ]);
  const r = json.result || {};
  if (!r.accessToken || !r.instanceUrl) {
    throw new Error(`Could not read an access token from the CLI for "${username}".`);
  }
  return { accessToken: r.accessToken, instanceUrl: r.instanceUrl, username: r.username || username };
}

module.exports = { listCliOrgs, getCliAuth };
