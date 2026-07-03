import React, { useEffect, useState } from 'react';
import SearchableSelect from './SearchableSelect.jsx';
import { api } from '../api';

const PRESETS = {
  'Apex code': ['ApexClass', 'ApexTrigger', 'ApexPage', 'ApexComponent'],
  Automation: ['Flow', 'FlowDefinition', 'WorkflowRule'],
  Security: ['Profile', 'PermissionSet', 'PermissionSetGroup'],
  'Schema': ['CustomObject', 'CustomField', 'CustomTab', 'Layout'],
};

export default function DriftDashboard({ baseOrg, onOpenType }) {
  const [types, setTypes] = useState([]);
  const [selected, setSelected] = useState([]);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!baseOrg) return;
    setResult(null);
    api
      .metadataTypes()
      .then((d) => setTypes(d.types))
      .catch((e) => setError(e.message));
  }, [baseOrg?.id]);

  function addType(t) {
    if (t && !selected.includes(t)) setSelected((s) => [...s, t]);
  }
  function removeType(t) {
    setSelected((s) => s.filter((x) => x !== t));
  }
  function applyPreset(list) {
    setSelected((s) => [...new Set([...s, ...list.filter((t) => types.includes(t))])]);
  }

  async function runScan() {
    if (selected.length === 0) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      setResult(await api.drift(selected));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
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
        <h2>Drift dashboard</h2>
        <p className="muted">
          Scan several metadata types at once to see where each org drifts from the base.
        </p>

        <div className="presets">
          <span className="muted">Quick add:</span>
          {Object.entries(PRESETS).map(([name, list]) => (
            <button key={name} className="chip-btn" onClick={() => applyPreset(list)}>
              + {name}
            </button>
          ))}
        </div>

        <div className="pickers" style={{ marginTop: 12 }}>
          <label>
            Add a type
            <SearchableSelect
              options={types.filter((t) => !selected.includes(t))}
              value=""
              onChange={addType}
              placeholder="Search a metadata type…"
            />
          </label>
          <button onClick={runScan} disabled={selected.length === 0 || loading}>
            {loading ? 'Scanning…' : `Scan ${selected.length} type${selected.length === 1 ? '' : 's'}`}
          </button>
        </div>

        {selected.length > 0 && (
          <div className="selected-types">
            {selected.map((t) => (
              <span key={t} className="chip removable" onClick={() => removeType(t)}>
                {t} ✕
              </span>
            ))}
          </div>
        )}
        {error && <p className="error">{error}</p>}
        {loading && <p className="muted">Comparing across orgs — large types can take a moment…</p>}
      </section>

      {result && <DriftTable data={result} onOpenType={onOpenType} />}
    </>
  );
}

function DriftCell({ summary, isBase, total }) {
  if (!summary || summary.error) {
    return <span className="cell er" title={summary?.error || ''}>!</span>;
  }
  if (isBase) return <span className="muted">{total} items</span>;
  const clean = summary.differ === 0 && summary.missing === 0 && summary.extra === 0;
  if (clean) return <span className="cell ok">✓ in sync</span>;
  return (
    <span className="drift-badge">
      {summary.differ > 0 && <span className="b-diff">≠{summary.differ}</span>}
      {summary.missing > 0 && <span className="b-miss">✗{summary.missing}</span>}
      {summary.extra > 0 && <span className="b-extra">+{summary.extra}</span>}
    </span>
  );
}

function DriftTable({ data, onOpenType }) {
  const baseIds = new Set(data.orgs.filter((o) => o.isBase).map((o) => o.orgId));
  return (
    <section className="panel">
      <h2>Results</h2>
      <div className="legend">
        <span className="b-diff">≠ differs</span>
        <span className="b-miss">✗ missing in org</span>
        <span className="b-extra">+ extra in org</span>
        <span className="drill-hint">👉 click a type to open its full matrix</span>
      </div>
      <div className="matrix-wrap">
        <table className="matrix">
          <thead>
            <tr>
              <th className="name-col">Type</th>
              {data.orgs.map((o) => (
                <th key={o.orgId}>
                  {o.label}
                  {o.isBase ? ' (base)' : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.types.map((t) => (
              <tr key={t.type} onClick={() => onOpenType(t.type)}>
                <td className="name-col">
                  {t.type} <span className="muted">({t.total})</span>
                </td>
                {data.orgs.map((o) => {
                  const summary = t.orgs.find((s) => s.orgId === o.orgId);
                  return (
                    <td key={o.orgId} className="matrix-cell">
                      <DriftCell summary={summary} isBase={baseIds.has(o.orgId)} total={t.total} />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
