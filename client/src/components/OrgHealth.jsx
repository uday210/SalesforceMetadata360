import React, { useEffect, useMemo, useState } from 'react';
import SearchableSelect from './SearchableSelect.jsx';
import { api, download, toCsv } from '../api';

const sevRank = { high: 0, medium: 1, low: 2, info: 3 };
const sevChip = { high: 'err', medium: 'missing', low: '', info: '' };

export default function OrgHealth({ orgs, baseOrg, ai }) {
  const [orgId, setOrgId] = useState('');
  const [objects, setObjects] = useState([]);
  const [object, setObject] = useState('');
  const [findings, setFindings] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [catFilter, setCatFilter] = useState('All');
  const [aiText, setAiText] = useState(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiErr, setAiErr] = useState(null);

  async function aiInsights() {
    setAiBusy(true);
    setAiErr(null);
    setAiText(null);
    try {
      const d = await api.aiHealthInsights(findings || []);
      setAiText(d.text);
    } catch (e) {
      setAiErr(e.message);
    } finally {
      setAiBusy(false);
    }
  }

  useEffect(() => {
    if (!orgId && orgs.length) setOrgId((orgs.find((o) => o.isBase) || orgs[0]).id);
  }, [orgs]);

  useEffect(() => {
    if (!orgId) return;
    setObject('');
    setFindings(null);
    api.inventoryObjects(orgId).then((d) => setObjects(d.objects.map((o) => o.name))).catch(() => {});
  }, [orgId]);

  async function scan() {
    setLoading(true);
    setError(null);
    setFindings(null);
    setAiText(null);
    setAiErr(null);
    try {
      const d = await api.orgHealth(orgId, object);
      setFindings(d.findings.slice().sort((a, b) => sevRank[a.severity] - sevRank[b.severity]));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  const cats = useMemo(() => ['All', ...new Set((findings || []).map((f) => f.category))], [findings]);
  const visible = useMemo(
    () => (findings || []).filter((f) => catFilter === 'All' || f.category === catFilter),
    [findings, catFilter]
  );
  const counts = useMemo(() => {
    const c = { high: 0, medium: 0, low: 0 };
    (findings || []).forEach((f) => (c[f.severity] = (c[f.severity] || 0) + 1));
    return c;
  }, [findings]);

  function exportCsv() {
    download('org-health.csv', toCsv(['Severity', 'Category', 'Item', 'Detail'], (findings || []).map((f) => [f.severity, f.category, f.item, f.detail])), 'text/csv');
  }

  if (!baseOrg) {
    return (
      <section className="panel">
        <p className="muted">Add and select a base org first.</p>
      </section>
    );
  }

  return (
    <>
      <section className="panel">
        <h2>Org health</h2>
        <p className="muted">
          Scans for governance and hygiene issues: inactive validation rules, permission sets granting Modify All
          Data, unused permission sets, and (for a chosen object) undocumented and unused custom fields.
        </p>
        <div className="pickers" style={{ marginTop: 12 }}>
          <label>
            Org
            <select value={orgId} onChange={(e) => setOrgId(e.target.value)}>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>{o.label}{o.isBase ? ' (base)' : ''}</option>
              ))}
            </select>
          </label>
          <label>
            Object (optional — enables field checks)
            <SearchableSelect options={objects} value={object} onChange={setObject} placeholder="(org-wide only)" />
          </label>
          <button onClick={scan} disabled={loading}>{loading ? 'Scanning…' : 'Run scan'}</button>
        </div>
        {object && <p className="muted">Field usage runs one query per custom field (capped at 150) — may take a moment.</p>}
        {error && <p className="error">{error}</p>}
      </section>

      {findings && (
        <section className="panel">
          <div className="panel-head">
            <h2>{findings.length} findings</h2>
            <div className="ai-actions">
              {ai && (
                <button className="link" onClick={aiInsights} disabled={aiBusy || !findings.length}>
                  {aiBusy ? '✨ Thinking…' : '✨ AI insights'}
                </button>
              )}
              <button className="link" onClick={exportCsv} disabled={!findings.length}>↓ Export CSV</button>
            </div>
          </div>
          {aiErr && <p className="error">{aiErr}</p>}
          {aiText && (
            <div className="ai-out">
              <div className="ai-out-head">AI remediation plan</div>
              <div className="ai-out-body">{aiText}</div>
            </div>
          )}
          <div className="matrix-summary">
            <span className="chip err">{counts.high || 0} high</span>
            <span className="chip missing">{counts.medium || 0} medium</span>
            <span className="chip">{counts.low || 0} low</span>
            <span className="spacer" />
            <label className="check">
              Category
              <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
                {cats.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
          </div>
          {findings.length === 0 ? (
            <p className="ok-banner">✓ No issues found.</p>
          ) : (
            <table className="summary">
              <tbody>
                {visible.map((f, i) => (
                  <tr key={i}>
                    <td><span className={`chip ${sevChip[f.severity] || ''}`}>{f.severity}</span></td>
                    <td><span className="tag">{f.category}</span></td>
                    <td><code>{f.item}</code></td>
                    <td style={{ width: '100%' }} className="muted">{f.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </>
  );
}
