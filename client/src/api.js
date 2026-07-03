async function request(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.data = data; // preserve flags like needsProductionConfirm
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  listOrgs: () => request('/api/orgs'),
  addOrg: (body) => request('/api/orgs', { method: 'POST', body: JSON.stringify(body) }),
  removeOrg: (id) => request(`/api/orgs/${id}`, { method: 'DELETE' }),
  setBase: (id) => request(`/api/orgs/${id}/base`, { method: 'PUT' }),
  openOrgUrl: (id) => request(`/api/orgs/${id}/open-url`),
  cliOrgs: () => request('/api/cli-orgs'),
  addFromCli: (body) => request('/api/orgs/from-cli', { method: 'POST', body: JSON.stringify(body) }),
  metadataTypes: (orgId) =>
    request(`/api/metadata-types${orgId ? `?orgId=${encodeURIComponent(orgId)}` : ''}`),
  components: (type, orgId) =>
    request(
      `/api/components?type=${encodeURIComponent(type)}${orgId ? `&orgId=${encodeURIComponent(orgId)}` : ''}`
    ),
  compare: (type, fullName) =>
    request('/api/compare', { method: 'POST', body: JSON.stringify({ type, fullName }) }),
  compareBulk: (type, fullNames) =>
    request('/api/compare-bulk', { method: 'POST', body: JSON.stringify({ type, fullNames }) }),
  drift: (types) => request('/api/drift', { method: 'POST', body: JSON.stringify({ types }) }),
  listSnapshots: () => request('/api/snapshots'),
  createSnapshot: (body) => request('/api/snapshots', { method: 'POST', body: JSON.stringify(body) }),
  deleteSnapshot: (id) => request(`/api/snapshots/${id}`, { method: 'DELETE' }),
  compareSnapshot: (id, orgId) =>
    request(`/api/snapshots/${id}/compare`, { method: 'POST', body: JSON.stringify({ orgId }) }),
  inventoryObjects: (orgId) => request(`/api/inventory/objects?orgId=${encodeURIComponent(orgId)}`),
  inventoryFields: (orgId, object) =>
    request(`/api/inventory/fields?orgId=${encodeURIComponent(orgId)}&object=${encodeURIComponent(object)}`),
  whereUsed: (orgId, object, field) =>
    request(
      `/api/where-used?orgId=${encodeURIComponent(orgId)}&object=${encodeURIComponent(
        object
      )}&field=${encodeURIComponent(field)}`
    ),
  deploy: (body) => request('/api/deploy', { method: 'POST', body: JSON.stringify(body) }),
  deployBulk: (body) => request('/api/deploy-bulk', { method: 'POST', body: JSON.stringify(body) }),
  deleteComponents: (body) => request('/api/delete', { method: 'POST', body: JSON.stringify(body) }),
  bulkCreateFields: (body) => request('/api/bulk/fields', { method: 'POST', body: JSON.stringify(body) }),
  createObject: (body) => request('/api/bulk/object', { method: 'POST', body: JSON.stringify(body) }),
  permissionParents: (orgId) => request(`/api/permission-parents?orgId=${encodeURIComponent(orgId)}`),
  updateFieldPermissions: (body) =>
    request('/api/update/field-permissions', { method: 'POST', body: JSON.stringify(body) }),
  updateFieldPermissionsBulk: (body) =>
    request('/api/update/field-permissions-bulk', { method: 'POST', body: JSON.stringify(body) }),
  searchUsers: (orgId, q) =>
    request(`/api/users?orgId=${encodeURIComponent(orgId)}&q=${encodeURIComponent(q || '')}`),
  compareUsers: (orgId, userIds) =>
    request('/api/compare-users', { method: 'POST', body: JSON.stringify({ orgId, userIds }) }),
  profileToPermset: (body) =>
    request('/api/convert/profile-to-permset', { method: 'POST', body: JSON.stringify(body) }),
  permsetToProfile: (body) =>
    request('/api/convert/permset-to-profile', { method: 'POST', body: JSON.stringify(body) }),
  deploySchema: (body) => request('/api/schema/deploy', { method: 'POST', body: JSON.stringify(body) }),
  packageDeploy: (body) => request('/api/package/deploy', { method: 'POST', body: JSON.stringify(body) }),
  search: (orgId, q) => request(`/api/search?orgId=${encodeURIComponent(orgId)}&q=${encodeURIComponent(q)}`),
  dependencies: (orgId, type, name) =>
    request(`/api/dependencies?orgId=${encodeURIComponent(orgId)}&type=${encodeURIComponent(type)}&name=${encodeURIComponent(name)}`),
  schedules: () => request('/api/schedules'),
  createSchedule: (body) => request('/api/schedules', { method: 'POST', body: JSON.stringify(body) }),
  deleteSchedule: (id) => request(`/api/schedules/${id}`, { method: 'DELETE' }),
  toggleSchedule: (id) => request(`/api/schedules/${id}/toggle`, { method: 'POST' }),
  runSchedule: (id) => request(`/api/schedules/${id}/run`, { method: 'POST' }),
  orgHealth: (orgId, object) =>
    request(`/api/health?orgId=${encodeURIComponent(orgId)}${object ? `&object=${encodeURIComponent(object)}` : ''}`),
  updateFields: (body) => request('/api/update/fields', { method: 'POST', body: JSON.stringify(body) }),
  upsertValidationRule: (body) =>
    request('/api/update/validation-rule', { method: 'POST', body: JSON.stringify(body) }),
  readValidationRule: (orgId, fullName) =>
    request(`/api/validation-rule?orgId=${encodeURIComponent(orgId)}&fullName=${encodeURIComponent(fullName)}`),
  listViewColumns: (orgId, fullName) =>
    request(`/api/listview-columns?orgId=${encodeURIComponent(orgId)}&fullName=${encodeURIComponent(fullName)}`),
  updateListViewColumns: (body) =>
    request('/api/update/listview-columns', { method: 'POST', body: JSON.stringify(body) }),
  picklistDependencies: (orgId, object) =>
    request(`/api/picklist-dependencies?orgId=${encodeURIComponent(orgId)}&object=${encodeURIComponent(object)}`),
  cloneField: (body) => request('/api/clone/field', { method: 'POST', body: JSON.stringify(body) }),
  cloneObject: (body) => request('/api/clone/object', { method: 'POST', body: JSON.stringify(body) }),
  updateRecordType: (body) => request('/api/update/record-type', { method: 'POST', body: JSON.stringify(body) }),
  addReportTypeColumns: (body) =>
    request('/api/update/report-type-columns', { method: 'POST', body: JSON.stringify(body) }),
  updateWorkflow: (body) => request('/api/update/workflow', { method: 'POST', body: JSON.stringify(body) }),
  fieldUsage: (orgId, object) =>
    request(`/api/field-usage?orgId=${encodeURIComponent(orgId)}&object=${encodeURIComponent(object)}`),
  searchLeads: (orgId, q) =>
    request(`/api/leads?orgId=${encodeURIComponent(orgId)}&q=${encodeURIComponent(q || '')}`),
  convertLeads: (body) => request('/api/convert-leads', { method: 'POST', body: JSON.stringify(body) }),
  customSettings: (orgId) => request(`/api/custom-settings?orgId=${encodeURIComponent(orgId)}`),
  copyCustomSetting: (body) => request('/api/copy-custom-setting', { method: 'POST', body: JSON.stringify(body) }),
  aiStatus: () => request('/api/ai/status'),
  aiExplainDiff: (body) => request('/api/ai/explain-diff', { method: 'POST', body: JSON.stringify(body) }),
  aiDeployRisk: (body) => request('/api/ai/deploy-risk', { method: 'POST', body: JSON.stringify(body) }),
  aiSchema: (prompt) => request('/api/ai/schema', { method: 'POST', body: JSON.stringify({ prompt }) }),
  aiChat: (messages) => request('/api/ai/chat', { method: 'POST', body: JSON.stringify({ messages }) }),
  aiHealthInsights: (findings) =>
    request('/api/ai/health-insights', { method: 'POST', body: JSON.stringify({ findings }) }),
  aiDeploymentPlan: (body) => request('/api/ai/deployment-plan', { method: 'POST', body: JSON.stringify(body) }),
  aiSoql: (orgId, prompt) => request('/api/ai/soql', { method: 'POST', body: JSON.stringify({ orgId, prompt }) }),
  runQuery: (orgId, soql) => request('/api/query', { method: 'POST', body: JSON.stringify({ orgId, soql }) }),
  aiDocument: (body) => request('/api/ai/document', { method: 'POST', body: JSON.stringify(body) }),
  aiApplyDocs: (body) => request('/api/ai/document/apply', { method: 'POST', body: JSON.stringify(body) }),
  recorderStatus: () => request('/api/recorder/status'),
  recorderStart: () => request('/api/recorder/start', { method: 'POST' }),
  recorderStop: () => request('/api/recorder/stop', { method: 'POST' }),
  exportComponents: (body) => request('/api/export', { method: 'POST', body: JSON.stringify(body) }),
  fieldPermissions: (orgId, object) =>
    request(
      `/api/export/field-permissions?orgId=${encodeURIComponent(orgId)}&object=${encodeURIComponent(object)}`
    ),
};

// Trigger a browser download of text content (CSV, etc.).
export function download(filename, text, mime = 'text/plain') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function toCsv(headers, rows) {
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [headers.map(cell).join(','), ...rows.map((r) => r.map(cell).join(','))].join('\n');
}
