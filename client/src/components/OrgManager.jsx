import React, { useState } from 'react';
import { api } from '../api';

const EMPTY = { label: '', instanceUrl: '', sessionId: '', apiVersion: '60.0' };

export default function OrgManager({ orgs, onAdd, onAddFromCli, onRemove, onSetBase }) {
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const [cliOpen, setCliOpen] = useState(false);
  const [cliOrgs, setCliOrgs] = useState([]);
  const [cliLoading, setCliLoading] = useState(false);
  const [cliError, setCliError] = useState(null);
  const [importing, setImporting] = useState('');
  const [collapsed, setCollapsed] = useState(false);

  const update = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onAdd(form);
      setForm(EMPTY);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleCli() {
    const next = !cliOpen;
    setCliOpen(next);
    if (next && cliOrgs.length === 0) {
      setCliLoading(true);
      setCliError(null);
      try {
        const d = await api.cliOrgs();
        setCliOrgs(d.orgs);
      } catch (err) {
        setCliError(err.message);
      } finally {
        setCliLoading(false);
      }
    }
  }

  async function openOrg(id) {
    // Open a blank tab synchronously (avoids popup blockers), then navigate it.
    const w = window.open('', '_blank');
    try {
      const { url } = await api.openOrgUrl(id);
      if (w) w.location = url;
      else window.location = url;
    } catch (err) {
      if (w) w.close();
      setError(err.message);
    }
  }

  const isAdded = (username) => orgs.some((o) => o.cliUsername === username);

  async function importOrg(o) {
    setImporting(o.username);
    setCliError(null);
    try {
      await onAddFromCli({ username: o.username, label: o.alias || o.username });
    } catch (err) {
      setCliError(err.message);
    } finally {
      setImporting('');
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>1 · Environments {orgs.length > 0 && <span className="count">({orgs.length})</span>}</h2>
        {orgs.length > 0 && (
          <button type="button" className="link" onClick={() => setCollapsed((c) => !c)}>
            {collapsed ? 'expand' : 'collapse'}
          </button>
        )}
      </div>

      {collapsed ? (
        <div className="org-chips">
          {orgs.map((o) => (
            <span key={o.id} className={`chip ${o.isBase ? 'ok' : ''}`}>
              {o.label}
              {o.isBase ? ' · base' : ''}
            </span>
          ))}
        </div>
      ) : (
        <>
      <button type="button" className="link" onClick={toggleCli}>
        {cliOpen ? '▾' : '▸'} Import from Salesforce CLI {cliOpen ? '' : '(recommended)'}
      </button>

      {cliOpen && (
        <div className="cli-box">
          {cliLoading && <p className="muted">Reading `sf org list`…</p>}
          {cliError && <p className="error">{cliError}</p>}
          {!cliLoading && cliOrgs.length === 0 && !cliError && (
            <p className="muted">No CLI orgs found. Run `sf org login web` first.</p>
          )}
          {cliOrgs.map((o) => (
            <div className="cli-org" key={o.username}>
              <div className="org-meta">
                <strong>{o.alias || o.username}</strong>
                <span className="muted">
                  {o.instanceUrl} · {o.connectedStatus}
                </span>
              </div>
              <button
                type="button"
                disabled={isAdded(o.username) || importing === o.username}
                onClick={() => importOrg(o)}
              >
                {isAdded(o.username) ? 'added' : importing === o.username ? 'importing…' : 'add'}
              </button>
            </div>
          ))}
        </div>
      )}

      <p className="muted or-divider">or add manually with a session ID</p>

      <form className="org-form" onSubmit={submit}>
        <input placeholder="Label (e.g. QA Sandbox)" value={form.label} onChange={update('label')} />
        <input
          placeholder="Instance URL (https://your-org.my.salesforce.com)"
          value={form.instanceUrl}
          onChange={update('instanceUrl')}
          required
        />
        <input
          placeholder="Session ID / Access token"
          value={form.sessionId}
          onChange={update('sessionId')}
          type="password"
          required
        />
        <input
          placeholder="API version"
          value={form.apiVersion}
          onChange={update('apiVersion')}
          style={{ maxWidth: 110 }}
        />
        <button type="submit" disabled={busy}>
          {busy ? 'Connecting…' : 'Add org'}
        </button>
      </form>
      {error && <p className="error">{error}</p>}

      {orgs.length === 0 ? (
        <p className="muted">No environments yet. Add at least one — the first becomes the base.</p>
      ) : (
        <ul className="org-list">
          {orgs.map((o) => (
            <li key={o.id} className={o.isBase ? 'base' : ''}>
              <label className="radio">
                <input
                  type="radio"
                  name="base"
                  checked={o.isBase}
                  onChange={() => onSetBase(o.id)}
                />
                <span className="badge">{o.isBase ? 'BASE' : 'set base'}</span>
              </label>
              <div className="org-meta">
                <strong>
                  {o.label}{' '}
                  {o.source === 'cli' && <span className="tag">CLI</span>}
                </strong>
                <span className="muted">{o.instanceUrl} · v{o.apiVersion}</span>
              </div>
              <button className="link" onClick={() => openOrg(o.id)}>
                open ↗
              </button>
              <button className="link danger" onClick={() => onRemove(o.id)}>
                remove
              </button>
            </li>
          ))}
        </ul>
      )}
        </>
      )}
    </section>
  );
}
