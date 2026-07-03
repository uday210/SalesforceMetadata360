import React, { useEffect, useMemo, useState } from 'react';
import ReactDiffViewer, { DiffMethod } from 'react-diff-viewer-continued';
import SearchableSelect from './SearchableSelect.jsx';
import { api } from '../api';

export default function Snapshots({ orgs, baseOrg, dark }) {
  const [types, setTypes] = useState([]);
  const [snapOrgId, setSnapOrgId] = useState('');
  const [snapType, setSnapType] = useState('');
  const [label, setLabel] = useState('');
  const [snaps, setSnaps] = useState([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const [compareData, setCompareData] = useState(null);
  const [openRow, setOpenRow] = useState(null);

  useEffect(() => {
    refresh();
  }, []);

  useEffect(() => {
    if (baseOrg) api.metadataTypes().then((d) => setTypes(d.types)).catch(() => {});
  }, [baseOrg?.id]);

  useEffect(() => {
    if (!snapOrgId && orgs.length) setSnapOrgId((orgs.find((o) => o.isBase) || orgs[0]).id);
  }, [orgs]);

  function refresh() {
    api.listSnapshots().then((d) => setSnaps(d.snapshots)).catch((e) => setError(e.message));
  }

  async function capture() {
    if (!snapOrgId || !snapType) return;
    setBusy('capture');
    setError(null);
    try {
      await api.createSnapshot({ orgId: snapOrgId, type: snapType, label });
      setLabel('');
      refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  async function del(id) {
    await api.deleteSnapshot(id);
    if (compareData?.snapshot.id === id) setCompareData(null);
    refresh();
  }

  async function compare(id, orgId) {
    setBusy(id);
    setError(null);
    setCompareData(null);
    setOpenRow(null);
    try {
      setCompareData(await api.compareSnapshot(id, orgId));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  const counts = useMemo(() => {
    const c = { identical: 0, changed: 0, added: 0, removed: 0 };
    (compareData?.results || []).forEach((r) => (c[r.status] += 1));
    return c;
  }, [compareData]);

  if (!baseOrg) {
    return (
      <section className="panel">
        <p className="muted">Add and select a base org first.</p>
      </section>
    );
  }

  const changedRows = (compareData?.results || []).filter((r) => r.status !== 'identical');

  return (
    <>
      <section className="panel">
        <h2>Capture a snapshot</h2>
        <p className="muted">
          Save an org's metadata for one type now, then compare the org against it later to see what
          changed.
        </p>
        <div className="pickers" style={{ marginTop: 12 }}>
          <label>
            Org
            <select value={snapOrgId} onChange={(e) => setSnapOrgId(e.target.value)}>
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
              value={snapType}
              onChange={setSnapType}
              placeholder="Search a metadata type…"
            />
          </label>
          <label>
            Label (optional)
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. QA before release" />
          </label>
          <button onClick={capture} disabled={!snapOrgId || !snapType || busy === 'capture'}>
            {busy === 'capture' ? 'Capturing…' : '📸 Capture'}
          </button>
        </div>
        {error && <p className="error">{error}</p>}
      </section>

      <section className="panel">
        <h2>Saved snapshots {snaps.length > 0 && <span className="count">({snaps.length})</span>}</h2>
        {snaps.length === 0 ? (
          <p className="muted">No snapshots yet.</p>
        ) : (
          <table className="summary">
            <thead>
              <tr>
                <th>Label</th>
                <th>Org</th>
                <th>Type</th>
                <th>Items</th>
                <th>Captured</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {snaps.map((s) => (
                <tr key={s.id}>
                  <td>{s.label}</td>
                  <td>{s.orgLabel}</td>
                  <td>{s.type}</td>
                  <td>{s.count}</td>
                  <td className="muted">{new Date(s.createdAt).toLocaleString()}</td>
                  <td>
                    <select
                      defaultValue=""
                      onChange={(e) => e.target.value && compare(s.id, e.target.value)}
                      title="Compare current state of an org against this snapshot"
                    >
                      <option value="">compare vs…</option>
                      {orgs.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <button className="link danger" onClick={() => del(s.id)}>
                      delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {busy && busy !== 'capture' && <p className="muted">Comparing…</p>}
      </section>

      {compareData && (
        <section className="panel">
          <h2>
            {compareData.snapshot.label} → current <strong>{compareData.orgLabel}</strong>
          </h2>
          <div className="matrix-summary">
            <span className="chip ok">{counts.identical} unchanged</span>
            <span className="chip missing">{counts.changed} changed</span>
            <span className="chip ok">{counts.added} added</span>
            <span className="chip err">{counts.removed} removed</span>
          </div>

          {changedRows.length === 0 ? (
            <p className="ok-banner">No changes since the snapshot — the org matches.</p>
          ) : (
            <table className="summary">
              <tbody>
                {changedRows.map((r) => (
                  <React.Fragment key={r.fullName}>
                    <tr>
                      <td>
                        <span className={`chip ${statusClass(r.status)}`}>{r.status}</span>
                      </td>
                      <td style={{ width: '100%' }}>{r.fullName}</td>
                      <td>
                        <button
                          className="link"
                          onClick={() => setOpenRow(openRow === r.fullName ? null : r.fullName)}
                        >
                          {openRow === r.fullName ? 'hide' : 'view diff'}
                        </button>
                      </td>
                    </tr>
                    {openRow === r.fullName && (
                      <tr>
                        <td colSpan={3}>
                          <div className="diff-wrap">
                            <ReactDiffViewer
                              oldValue={r.snapshotContent || ''}
                              newValue={r.currentContent || ''}
                              splitView
                              useDarkTheme={dark}
                              compareMethod={DiffMethod.LINES}
                              leftTitle="Snapshot"
                              rightTitle={`Current (${compareData.orgLabel})`}
                            />
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </>
  );
}

function statusClass(status) {
  if (status === 'changed') return 'missing';
  if (status === 'added') return 'ok';
  if (status === 'removed') return 'err';
  return '';
}
