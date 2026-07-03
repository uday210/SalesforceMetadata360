import React, { useEffect, useMemo, useState } from 'react';
import SearchableSelect from './SearchableSelect.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import { api } from '../api';

export default function OrgTools({ orgs, baseOrg }) {
  const [mode, setMode] = useState('clone'); // 'clone' | 'delete'
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [types, setTypes] = useState([]);
  const [type, setType] = useState('');
  const [components, setComponents] = useState([]);
  const [selected, setSelected] = useState(() => new Set());
  const [filter, setFilter] = useState('');
  const [loading, setLoading] = useState('');
  const [error, setError] = useState(null);
  const [confirm, setConfirm] = useState(null); // null | 'confirm' | 'confirm-prod'
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState(null);

  // The org whose components we list: the source (clone) or the target (delete).
  const primaryId = mode === 'clone' ? sourceId : targetId;

  useEffect(() => {
    if (orgs.length === 0) return;
    const base = (orgs.find((o) => o.isBase) || orgs[0]).id;
    const other = (orgs.find((o) => o.id !== base) || {}).id || '';
    setSourceId((s) => s || base);
    setTargetId((t) => t || other);
  }, [orgs]);

  useEffect(() => {
    if (!primaryId) return;
    setTypes([]);
    setType('');
    resetPicks();
    setLoading('types');
    api
      .metadataTypes(primaryId)
      .then((d) => setTypes(d.types))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(''));
  }, [primaryId]);

  useEffect(() => {
    if (!primaryId || !type) return;
    resetPicks();
    setLoading('components');
    api
      .components(type, primaryId)
      .then((d) => setComponents(d.components))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(''));
  }, [type, primaryId]);

  function resetPicks() {
    setComponents([]);
    setSelected(new Set());
    setResults(null);
    setConfirm(null);
    setError(null);
  }

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? components.filter((c) => c.toLowerCase().includes(q)) : components;
  }, [components, filter]);

  function toggle(name) {
    setSelected((s) => {
      const next = new Set(s);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });
  }
  const selectAll = () => setSelected(new Set(visible));
  const clearAll = () => setSelected(new Set());

  const orgLabel = (id) => orgs.find((o) => o.id === id)?.label || '';
  const canRun =
    type &&
    selected.size > 0 &&
    (mode === 'delete' || (sourceId && targetId && sourceId !== targetId));

  async function run(confirmProduction) {
    setBusy(true);
    setError(null);
    setResults(null);
    const fullNames = [...selected];
    try {
      const d =
        mode === 'clone'
          ? await api.deployBulk({ sourceOrgId: sourceId, targetOrgId: targetId, type, fullNames, confirmProduction })
          : await api.deleteComponents({ orgId: targetId, type, fullNames, confirmProduction });
      setResults(d.results);
      setConfirm(null);
    } catch (e) {
      if (e.data?.needsProductionConfirm) setConfirm('confirm-prod');
      else {
        setError(e.message);
        setConfirm(null);
      }
    } finally {
      setBusy(false);
    }
  }

  if (!baseOrg) {
    return (
      <section className="panel">
        <p className="muted">Add and select a base org first.</p>
      </section>
    );
  }
  if (orgs.length < 2 && mode === 'clone') {
    // still allow, but hint
  }

  return (
    <>
      <section className="panel">
        <h2>Clone / Delete metadata</h2>
        <p className="muted">
          Clone components of any type from one org to another, or delete them from an org. Writes to
          production require explicit confirmation.
        </p>

        <div className="pickers" style={{ marginTop: 12 }}>
          <label>
            Action
            <div className="mode-toggle">
              <button className={mode === 'clone' ? 'active' : ''} onClick={() => setMode('clone')}>
                Clone
              </button>
              <button className={mode === 'delete' ? 'active' : ''} onClick={() => setMode('delete')}>
                Delete
              </button>
            </div>
          </label>

          {mode === 'clone' && (
            <label>
              From (source)
              <select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                    {o.isBase ? ' (base)' : ''}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label>
            {mode === 'clone' ? 'To (target)' : 'Org'}
            <select value={targetId} onChange={(e) => setTargetId(e.target.value)}>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                  {o.isBase ? ' (base)' : ''}
                </option>
              ))}
            </select>
          </label>

          <label>
            Type
            <SearchableSelect
              options={types}
              value={type}
              onChange={setType}
              placeholder={loading === 'types' ? 'Loading types…' : 'Search a metadata type…'}
              disabled={loading === 'types'}
            />
          </label>
        </div>
        {mode === 'clone' && sourceId === targetId && (
          <p className="error">Source and target must be different orgs.</p>
        )}
        {error && <p className="error">{error}</p>}
      </section>

      {type && (
        <section className="panel">
          <div className="panel-head">
            <h2>
              {mode === 'clone' ? 'Clone' : 'Delete'} {type}{' '}
              <span className="muted">
                ({selected.size} of {components.length} selected)
              </span>
            </h2>
            <span>
              <button className="link" onClick={selectAll} disabled={!visible.length}>
                select all
              </button>
              <button className="link" onClick={clearAll} disabled={!selected.size}>
                clear
              </button>
            </span>
          </div>

          <div className="struct-head">
            <input placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            {loading === 'components' && <span className="muted">Loading…</span>}
          </div>

          <div className="pick-list">
            {visible.map((c) => (
              <label key={c} className="pick-item">
                <input type="checkbox" checked={selected.has(c)} onChange={() => toggle(c)} />
                {c}
              </label>
            ))}
            {!loading && visible.length === 0 && <p className="muted">No components.</p>}
          </div>

          <div className="diff-toolbar">
            <button
              className={mode === 'delete' ? 'danger-btn' : ''}
              disabled={!canRun || busy}
              onClick={() => setConfirm('confirm')}
            >
              {mode === 'clone'
                ? `Clone ${selected.size} → ${orgLabel(targetId)}`
                : `Delete ${selected.size} from ${orgLabel(targetId)}`}
            </button>
          </div>

          <ConfirmDialog
            open={!!confirm}
            danger={mode === 'delete' || confirm === 'confirm-prod'}
            title={
              confirm === 'confirm-prod'
                ? 'Write to PRODUCTION?'
                : mode === 'clone'
                ? 'Clone components'
                : 'Delete components'
            }
            confirmLabel={confirm === 'confirm-prod' ? `Yes, ${mode === 'clone' ? 'clone' : 'delete'} in production` : mode === 'clone' ? 'Clone' : 'Delete'}
            busy={busy}
            onConfirm={() => run(confirm === 'confirm-prod')}
            onCancel={() => setConfirm(null)}
          >
            {confirm === 'confirm-prod' ? (
              <>
                ⚠️ <strong>{orgLabel(targetId)}</strong> is a <strong>PRODUCTION</strong> org. Really{' '}
                {mode === 'clone' ? 'clone' : 'DELETE'} {selected.size} {type} component(s)?
              </>
            ) : mode === 'clone' ? (
              <>
                Clone {selected.size} {type} component(s) from <strong>{orgLabel(sourceId)}</strong> to{' '}
                <strong>{orgLabel(targetId)}</strong>? This overwrites them in the target.
              </>
            ) : (
              <>
                ⚠️ Permanently delete {selected.size} {type} component(s) from <strong>{orgLabel(targetId)}</strong>?
                This cannot be undone.
              </>
            )}
          </ConfirmDialog>

          {results && (
            <table className="summary">
              <tbody>
                {results.map((r) => (
                  <tr key={r.fullName}>
                    <td>
                      <span className={`chip ${r.success ? 'ok' : 'err'}`}>
                        {r.success ? (mode === 'clone' ? (r.created ? 'created' : 'updated') : 'deleted') : 'failed'}
                      </span>
                    </td>
                    <td style={{ width: '100%' }}>
                      <code>{r.fullName}</code>
                      {!r.success && <span className="error"> — {r.errors}</span>}
                    </td>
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
