const https = require('https');
const crypto = require('crypto');
const store = require('./store');
const sf = require('./sf');

/**
 * Minimal Claude client over raw HTTPS (works on Node 16 without the SDK,
 * which requires Node ≥18). Key comes from ANTHROPIC_API_KEY, server-side only.
 */
const DEFAULT_MODEL = 'claude-opus-4-8';
const CHEAP_MODEL = 'claude-haiku-4-5';

const enabled = () => !!process.env.ANTHROPIC_API_KEY;

function anthropic(body) {
  return new Promise((resolve, reject) => {
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) return reject(new Error('ANTHROPIC_API_KEY is not set on the server'));
    const payload = JSON.stringify(body);
    const req = https.request(
      {
        hostname: 'api.anthropic.com',
        path: '/v1/messages',
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
          'content-length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (d) => (data += d));
        res.on('end', () => {
          try {
            const json = JSON.parse(data);
            if (res.statusCode >= 400) reject(new Error(json.error?.message || `Claude API ${res.statusCode}`));
            else resolve(json);
          } catch (e) {
            reject(new Error(`Bad response from Claude API: ${e.message}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

const textOf = (msg) => (msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');
const clip = (s, n = 60000) => (s && s.length > n ? `${s.slice(0, n)}\n…(truncated)…` : s || '(empty)');

/** Plain-English explanation of a diff between two versions of a component. */
async function explainDiff({ type, fullName, baseLabel, targetLabel, baseContent, targetContent }) {
  const system =
    'You are a senior Salesforce release engineer. Explain the difference between two versions of a metadata component in clear, concise plain English for an admin/developer. Lead with a one-sentence summary, then short bullet points of what changed and any deployment risk. Do not repeat the raw content back.';
  const user = `Metadata type: ${type}\nComponent: ${fullName}\n\n=== ${baseLabel} (base) ===\n${clip(baseContent)}\n\n=== ${targetLabel} ===\n${clip(targetContent)}`;
  const msg = await anthropic({ model: CHEAP_MODEL, max_tokens: 1024, system, messages: [{ role: 'user', content: user }] });
  return textOf(msg);
}

/** Risk assessment of deploying source over target. */
async function deployRisk({ type, fullName, sourceLabel, targetLabel, sourceContent, targetContent }) {
  const system =
    'You are a Salesforce deployment reviewer. Assess the risk of deploying the SOURCE version over the TARGET version of a component. Start your reply with exactly one line "RISK: LOW", "RISK: MEDIUM", or "RISK: HIGH". Then give concise bullets covering breaking changes, data-loss risk, and gotchas (e.g. required fields, deleted fields, master-detail, active flags). Be practical and brief.';
  const user = `Metadata type: ${type}\nComponent: ${fullName}\n\n=== SOURCE: ${sourceLabel} (will be deployed) ===\n${clip(sourceContent)}\n\n=== TARGET: ${targetLabel} (will be overwritten) ===\n${clip(targetContent)}`;
  const msg = await anthropic({ model: DEFAULT_MODEL, max_tokens: 1024, system, messages: [{ role: 'user', content: user }] });
  return textOf(msg);
}

const FIELD_TYPES =
  'Text, TextArea, LongTextArea, Number, Currency, Percent, Checkbox, Date, DateTime, Email, Phone, Url, Picklist, MultiselectPicklist, Lookup, MasterDetail';

/** Turn a natural-language description into schema-builder JSON. */
async function schemaFromPrompt(prompt) {
  const system =
    'You design Salesforce object schemas. Reply with ONLY a JSON object (no prose, no markdown fences) of this shape:\n' +
    '{"objects":[{"apiName":string,"label":string,"isNew":boolean,"nameType":"Text"|"AutoNumber","fields":[{"label":string,"name":string,"type":string,"picklistValues"?:string,"required"?:boolean,"referenceTo"?:string}]}],"relationships":[{"childApi":string,"parentApi":string,"type":"Lookup"|"MasterDetail","relName":string,"label":string}]}\n' +
    `field "type" must be one of: ${FIELD_TYPES}. ` +
    'For NEW custom objects set isNew=true and apiName WITHOUT the __c suffix (letters/underscores only). ' +
    'picklistValues is a pipe-separated string. For Lookup/MasterDetail fields set referenceTo to the target object API name (append __c for new custom objects, e.g. "Invoice__c"; standard objects like "Account" stay as-is). ' +
    'In relationships, childApi/parentApi are object API names (append __c for new custom objects). Prefer relationships[] over per-field Lookups for links between two objects you are creating. Keep it minimal and correct.';
  const msg = await anthropic({ model: DEFAULT_MODEL, max_tokens: 4096, system, messages: [{ role: 'user', content: prompt }] });
  let text = textOf(msg).trim();
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, ''); // strip fences if any
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('The model did not return valid schema JSON — try rephrasing.');
  }
}

// Strip markdown fences and parse a JSON object/array the model returned.
// Falls back to extracting the outermost {...} / [...] if there is stray prose.
function parseModelJson(text, whatFailed) {
  const t = (text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  try {
    return JSON.parse(t);
  } catch {
    const first = t.search(/[{[]/);
    const last = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'));
    if (first >= 0 && last > first) {
      try {
        return JSON.parse(t.slice(first, last + 1));
      } catch {
        /* fall through */
      }
    }
    throw new Error(whatFailed || 'The model did not return valid JSON — try rephrasing.');
  }
}

/** Prioritized, plain-English remediation plan from org-health findings. */
async function healthInsights(findings) {
  const list = Array.isArray(findings) ? findings : [];
  if (!list.length) return 'No findings were provided — run a scan first.';
  const system =
    'You are a Salesforce org health advisor. Given automated health findings, write a prioritized remediation plan. ' +
    'Begin with a one- to two-sentence overall assessment. Then group recommendations under **High priority**, ' +
    '**Medium priority**, and **Low priority** markdown headings (omit any empty group). For each item give a short ' +
    '"why it matters" and a concrete, specific fix (which setup area, API, or step). Merge similar findings rather than ' +
    'repeating them. Be concise and practical. Use markdown.';
  const user = `Findings (${list.length}):\n${clip(JSON.stringify(list), 40000)}`;
  const msg = await anthropic({ model: DEFAULT_MODEL, max_tokens: 2048, system, messages: [{ role: 'user', content: user }] });
  return textOf(msg);
}

/** Turn a natural-language question into a single read-only SOQL query. */
async function soqlFromPrompt({ prompt, schema }) {
  const system =
    'You translate a natural-language question into ONE read-only Salesforce SOQL query. ' +
    'Reply with ONLY a JSON object: {"soql": string, "explanation": string}. No markdown fences. ' +
    'Rules: a single SELECT statement, no trailing semicolon, no DML or DDL. Use only objects that appear in the provided ' +
    'schema; for standard objects you may use well-known standard fields. Add "LIMIT 50" unless the user asks for a count ' +
    '(use SELECT COUNT()) or a specific number. Use relationship syntax (e.g. Account.Name, or a subquery) where helpful. ' +
    'If the request cannot be expressed as SOQL, return an empty soql and explain why in one sentence.';
  const user = `Question: ${prompt}\n\nObjects available in this org:\n${clip(schema, 30000)}`;
  const msg = await anthropic({ model: DEFAULT_MODEL, max_tokens: 1024, system, messages: [{ role: 'user', content: user }] });
  const out = parseModelJson(textOf(msg), 'The model did not return a valid query.');
  return { soql: (out.soql || '').trim(), explanation: out.explanation || '' };
}

/** Ordered deployment plan + risk for a set of components. */
async function deploymentPlan({ members, sourceLabel, targetLabel, checkOnly, testLevel }) {
  const list = Array.isArray(members) ? members : [];
  const system =
    'You are a Salesforce release manager. Given components to deploy from a source org to a target org, produce a ' +
    'markdown plan with these sections: **Assessment** (1-2 sentences); **Deployment order** (numbered waves that respect ' +
    'Salesforce dependency rules — e.g. custom objects & fields before layouts, permission sets before profiles, Apex ' +
    'before metadata that references it); **Watch-outs** (dependency gaps, prerequisites likely missing in the target, ' +
    'destructive or irreversible changes); **Test level** (recommend one of NoTestRun / RunSpecifiedTests / RunLocalTests / ' +
    'RunAllTestsInOrg and say why); and **Rollback checklist**. Be specific and concise.';
  const user =
    `Source: ${sourceLabel || 'source'}\nTarget: ${targetLabel || 'target'}\n` +
    `Mode: ${checkOnly ? 'validate only' : 'deploy'}${testLevel ? ` · testLevel=${testLevel}` : ''}\n\n` +
    `Components (${list.length}):\n${list.map((m) => `- ${m.type}: ${m.fullName}`).join('\n')}`;
  const msg = await anthropic({ model: DEFAULT_MODEL, max_tokens: 2048, system, messages: [{ role: 'user', content: user }] });
  return textOf(msg);
}

const DOC_SYSTEM =
  'You are a Salesforce documentation writer. For each custom field, write a clear business-facing description and short ' +
  'inline help text. Reply with ONLY JSON: {"items":[{"fullName":string,"label":string,"description":string,"helpText":string}]}. ' +
  'No markdown fences. "description": 1-2 sentences on what the field stores and how it is used. "helpText": <=120 chars of ' +
  'user-facing guidance shown on hover. Infer meaning from the field label, type, picklist values, and object name. Do not ' +
  'invent formulas or specific values. Return exactly one item per input field, echoing its fullName and label unchanged.';

async function documentBatch(object, fields) {
  const user = `Object: ${object}\nFields:\n${clip(JSON.stringify(fields), 40000)}`;
  const msg = await anthropic({ model: DEFAULT_MODEL, max_tokens: 4096, system: DOC_SYSTEM, messages: [{ role: 'user', content: user }] });
  const out = parseModelJson(textOf(msg), 'The model did not return valid documentation JSON.');
  return Array.isArray(out.items) ? out.items : [];
}

/**
 * Generate a business description + inline help text for custom fields.
 * Batched so large objects (100+ fields) never overflow a single response;
 * batches run with limited concurrency.
 */
async function documentFields({ object, fields }) {
  const list = Array.isArray(fields) ? fields : [];
  if (!list.length) return { items: [] };
  const BATCH = 12;
  const CONCURRENCY = 4;
  const batches = [];
  for (let i = 0; i < list.length; i += BATCH) batches.push(list.slice(i, i + BATCH));
  const items = [];
  for (let i = 0; i < batches.length; i += CONCURRENCY) {
    const wave = await Promise.all(batches.slice(i, i + CONCURRENCY).map((b) => documentBatch(object, b)));
    wave.forEach((r) => items.push(...r));
  }
  return { items };
}

// --- Agentic assistant (read-only tools over the connected orgs) -----------

const CHAT_TOOLS = [
  { name: 'list_orgs', description: 'List the connected Salesforce orgs and which one is the base.', input_schema: { type: 'object', properties: {} } },
  { name: 'list_metadata_types', description: 'List metadata type names available in the base org.', input_schema: { type: 'object', properties: {} } },
  {
    name: 'list_components',
    description: 'List components of a metadata type in the base org.',
    input_schema: { type: 'object', properties: { type: { type: 'string' } }, required: ['type'] },
  },
  {
    name: 'compare_component',
    description: 'Compare one component across all orgs. Returns present/identical per org (vs base).',
    input_schema: { type: 'object', properties: { type: { type: 'string' }, fullName: { type: 'string' } }, required: ['type', 'fullName'] },
  },
  {
    name: 'where_used',
    description: 'Find where a field is used (dependencies, field permissions, Apex) in the base org.',
    input_schema: { type: 'object', properties: { object: { type: 'string' }, field: { type: 'string' } }, required: ['object', 'field'] },
  },
];

async function runTool(name, input) {
  const base = store.getBaseOrg();
  if (!base) return 'No base org is configured.';
  if (name === 'list_orgs') {
    return store.listOrgs().map((o) => ({ label: o.label, isBase: o.isBase }));
  }
  if (name === 'list_metadata_types') {
    return (await sf.describeTypes(base)).slice(0, 400);
  }
  if (name === 'list_components') {
    const list = await sf.listComponents(base, input.type);
    return { count: list.length, components: list.slice(0, 200), truncated: list.length > 200 };
  }
  if (name === 'compare_component') {
    const orgs = store.listOrgs();
    const cells = await Promise.all(
      orgs.map(async (pub) => {
        const org = store.getOrg(pub.id);
        try {
          const c = await sf.fetchComponent(org, input.type, input.fullName);
          return { org: org.label, isBase: org.isBase, present: c.present, hash: c.present ? crypto.createHash('sha1').update(c.content).digest('hex') : null };
        } catch (e) {
          return { org: org.label, present: false, error: e.message };
        }
      })
    );
    const baseHash = cells.find((c) => c.isBase)?.hash;
    return cells.map((c) => ({ org: c.org, isBase: c.isBase, present: c.present, identical: c.present && baseHash && c.hash === baseHash, error: c.error }));
  }
  if (name === 'where_used') {
    return await sf.whereUsed(base, input.object, input.field);
  }
  return `Unknown tool: ${name}`;
}

async function chat(messages) {
  const system =
    'You are an assistant embedded in a Salesforce metadata comparison tool. Use the tools to inspect the user\'s connected orgs (the "base" org is the reference). Answer questions about metadata differences across orgs, where fields are used, and what components exist. Be concise and concrete. You are READ-ONLY — you cannot modify orgs; if asked to change something, explain which tab in the app does it (Clone/Delete, Create, Update, Schema builder).';
  const convo = messages.map((m) => ({ role: m.role, content: m.content }));
  const toolLog = [];
  for (let i = 0; i < 6; i++) {
    const msg = await anthropic({ model: DEFAULT_MODEL, max_tokens: 2048, system, tools: CHAT_TOOLS, messages: convo });
    if (msg.stop_reason === 'tool_use') {
      convo.push({ role: 'assistant', content: msg.content });
      const results = [];
      for (const block of msg.content) {
        if (block.type === 'tool_use') {
          let out;
          try {
            out = await runTool(block.name, block.input || {});
          } catch (e) {
            out = `Error: ${e.message}`;
          }
          toolLog.push({ name: block.name, input: block.input });
          results.push({ type: 'tool_result', tool_use_id: block.id, content: typeof out === 'string' ? out : JSON.stringify(out) });
        }
      }
      convo.push({ role: 'user', content: results });
      continue;
    }
    return { reply: textOf(msg), toolLog };
  }
  return { reply: 'Stopped after several steps — please narrow the question.', toolLog };
}

module.exports = {
  enabled,
  explainDiff,
  deployRisk,
  schemaFromPrompt,
  chat,
  healthInsights,
  soqlFromPrompt,
  deploymentPlan,
  documentFields,
};
