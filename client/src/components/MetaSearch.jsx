import React, { useMemo, useState, useEffect } from 'react';
import { api } from '../api';

export default function MetaSearch({ orgs, baseOrg }) {
  const [orgId, setOrgId] = useState('');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!orgId && orgs.length) setOrgId((orgs.find((o) => o.isBase) || orgs[0]).id);
  }, [orgs]);

  async function run() {
    if (!q.trim()) return;
    setLoading(true);
    setError(null);
    setHits(null);
    try {
      const d = await api.search(orgId, q.trim());
      setHits(d.hits);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  const grouped = useMemo(() => {
    const g = {};
    (hits || []).forEach((h) => (g[h.type] = g[h.type] || []).push(h));
    return g;
  }, [hits]);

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
        <h2>Search metadata</h2>
        <p className="muted">
          Search across Apex classes, triggers, Visualforce pages and components for a term (field API name,
          formula fragment, method, string). Case-insensitive.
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
            Search term
            <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && run()} placeholder="e.g. Budget_Year__c" />
          </label>
          <button onClick={run} disabled={loading || !q.trim()}>{loading ? 'Searching…' : 'Search'}</button>
        </div>
        {loading && <p className="muted">Scanning source in all code components…</p>}
        {error && <p className="error">{error}</p>}
      </section>

      {hits && (
        <section className="panel">
          <h2>{hits.length} match{hits.length === 1 ? '' : 'es'}</h2>
          {hits.length === 0 && <p className="muted">No matches in code components.</p>}
          {Object.entries(grouped).map(([type, list]) => (
            <div key={type} className="perm-section">
              <h3>{type} <span className="muted">({list.length})</span></h3>
              <table className="summary">
                <tbody>
                  {list.map((h, i) => (
                    <tr key={i}>
                      <td style={{ whiteSpace: 'nowrap' }}><code>{h.name}</code></td>
                      <td style={{ width: '100%' }} className="muted"><code>{h.snippet}</code></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
