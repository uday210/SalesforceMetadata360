import React, { useEffect, useState } from 'react';
import SearchableSelect from './SearchableSelect.jsx';
import { api } from '../api';

export default function Scheduler({ orgs, baseOrg }) {
  const [schedules, setSchedules] = useState([]);
  const [types, setTypes] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState('');

  // create form
  const [jobType, setJobType] = useState('backup');
  const [orgId, setOrgId] = useState('');
  const [targetOrgId, setTargetOrgId] = useState('');
  const [selTypes, setSelTypes] = useState([]);
  const [interval, setInterval] = useState(24);

  useEffect(() => {
    refresh();
  }, []);
  useEffect(() => {
    if (baseOrg) api.metadataTypes().then((d) => setTypes(d.types)).catch(() => {});
  }, [baseOrg?.id]);
  useEffect(() => {
    if (!orgId && orgs.length) setOrgId((orgs.find((o) => o.isBase) || orgs[0]).id);
    if (!targetOrgId && orgs.length) setTargetOrgId((orgs.find((o) => !o.isBase) || orgs[0]).id);
  }, [orgs]);

  function refresh() {
    api.schedules().then((d) => setSchedules(d.schedules)).catch((e) => setError(e.message));
  }

  async function create() {
    if (selTypes.length === 0) return;
    setBusy('create');
    setError(null);
    try {
      await api.createSchedule({
        type: jobType,
        orgId: jobType === 'backup' ? orgId : undefined,
        targetOrgId: jobType === 'drift' ? targetOrgId : undefined,
        metadataTypes: selTypes,
        intervalHours: Number(interval),
      });
      setSelTypes([]);
      refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  async function act(fn, id) {
    setBusy(id);
    try {
      await fn(id);
      refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  const orgLabel = (id) => orgs.find((o) => o.id === id)?.label || id;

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
        <h2>Scheduled jobs</h2>
        <p className="muted">
          Run recurring <strong>backups</strong> (snapshot an org's metadata to disk) or <strong>drift</strong>
          checks (base vs a target org) every N hours. Jobs run while the server is running.
        </p>
        <div className="pickers" style={{ marginTop: 12 }}>
          <label>
            Job
            <div className="mode-toggle">
              <button className={jobType === 'backup' ? 'active' : ''} onClick={() => setJobType('backup')}>Backup</button>
              <button className={jobType === 'drift' ? 'active' : ''} onClick={() => setJobType('drift')}>Drift check</button>
            </div>
          </label>
          {jobType === 'backup' ? (
            <label>
              Org to back up
              <select value={orgId} onChange={(e) => setOrgId(e.target.value)}>
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>{o.label}{o.isBase ? ' (base)' : ''}</option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              Target (vs base {baseOrg.label})
              <select value={targetOrgId} onChange={(e) => setTargetOrgId(e.target.value)}>
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>{o.label}{o.isBase ? ' (base)' : ''}</option>
                ))}
              </select>
            </label>
          )}
          <label>
            Every (hours)
            <input type="number" min="1" value={interval} onChange={(e) => setInterval(e.target.value)} style={{ width: 90 }} />
          </label>
          <button onClick={create} disabled={selTypes.length === 0 || busy === 'create'}>
            {busy === 'create' ? 'Creating…' : 'Create job'}
          </button>
        </div>
        <div className="pickers" style={{ marginTop: 8 }}>
          <label>
            Metadata types
            <SearchableSelect
              options={types.filter((t) => !selTypes.includes(t))}
              value=""
              onChange={(t) => t && setSelTypes((s) => [...s, t])}
              placeholder="Add a type…"
            />
          </label>
        </div>
        {selTypes.length > 0 && (
          <div className="selected-types">
            {selTypes.map((t) => (
              <span key={t} className="chip removable" onClick={() => setSelTypes((s) => s.filter((x) => x !== t))}>
                {t} ✕
              </span>
            ))}
          </div>
        )}
        {error && <p className="error">{error}</p>}
      </section>

      <section className="panel">
        <h2>Jobs {schedules.length > 0 && <span className="count">({schedules.length})</span>}</h2>
        {schedules.length === 0 ? (
          <p className="muted">No scheduled jobs yet.</p>
        ) : (
          schedules.map((s) => {
            const last = (s.history || [])[0];
            return (
              <div key={s.id} className="job-row">
                <div className="job-meta">
                  <strong>
                    {s.type === 'backup' ? `Backup ${orgLabel(s.orgId)}` : `Drift ${baseOrg.label} → ${orgLabel(s.targetOrgId)}`}
                  </strong>
                  <span className="muted">
                    {s.metadataTypes.join(', ')} · every {s.intervalHours}h · {s.enabled ? 'enabled' : 'paused'}
                  </span>
                  {last && (
                    <span className={last.alert ? 'error' : 'muted'}>
                      last {new Date(last.at).toLocaleString()}: {last.summary}
                    </span>
                  )}
                </div>
                <div className="row-actions">
                  <button className="link" onClick={() => act(api.runSchedule, s.id)} disabled={busy === s.id}>
                    {busy === s.id ? '…' : 'run now'}
                  </button>
                  <button className="link" onClick={() => act(api.toggleSchedule, s.id)}>
                    {s.enabled ? 'pause' : 'resume'}
                  </button>
                  <button className="link danger" onClick={() => act(api.deleteSchedule, s.id)}>delete</button>
                </div>
              </div>
            );
          })
        )}
      </section>
    </>
  );
}
