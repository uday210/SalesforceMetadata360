import React, { useEffect, useRef, useState } from 'react';
import ConfirmDialog from './ConfirmDialog.jsx';
import { api } from '../api';

export default function LeadConvert({ orgs, baseOrg }) {
  const [orgId, setOrgId] = useState('');
  const [q, setQ] = useState('');
  const [leads, setLeads] = useState([]);
  const [selected, setSelected] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [prod, setProd] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [error, setError] = useState(null);
  const [results, setResults] = useState(null);
  const debounce = useRef(null);

  useEffect(() => {
    if (!orgId && orgs.length) setOrgId((orgs.find((o) => o.isBase) || orgs[0]).id);
  }, [orgs]);

  useEffect(() => {
    if (!orgId) return;
    setSelected(new Set());
    clearTimeout(debounce.current);
    debounce.current = setTimeout(() => {
      api.searchLeads(orgId, q).then((d) => setLeads(d.leads)).catch((e) => setError(e.message));
    }, 300);
    return () => clearTimeout(debounce.current);
  }, [q, orgId]);

  function toggle(id) {
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }

  async function run(confirmProduction) {
    setBusy(true);
    setError(null);
    setResults(null);
    try {
      const d = await api.convertLeads({ orgId, leadIds: [...selected], confirmProduction });
      setResults(d.results);
      setConfirm(null);
      setProd(false);
    } catch (e) {
      if (e.data?.needsProductionConfirm) {
        setProd(true);
        setConfirm('prod');
      } else {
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
  const orgLabel = orgs.find((o) => o.id === orgId)?.label || '';

  return (
    <>
      <section className="panel">
        <h2>Convert leads</h2>
        <p className="muted">
          Bulk-converts leads (creating Account / Contact / Opportunity) using the org's default converted
          status. This changes <strong>data</strong>, not metadata — use with care.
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
            Search leads
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="name or company…" />
          </label>
          <button onClick={() => setConfirm('go')} disabled={!selected.size || busy}>
            Convert {selected.size} lead{selected.size === 1 ? '' : 's'}
          </button>
        </div>
        <div className="pick-list" style={{ maxHeight: 320 }}>
          {leads.map((l) => (
            <label key={l.id} className="pick-item">
              <input type="checkbox" checked={selected.has(l.id)} onChange={() => toggle(l.id)} />
              {l.name} <span className="muted">— {l.company} ({l.status})</span>
            </label>
          ))}
          {leads.length === 0 && <p className="muted">No unconverted leads found.</p>}
        </div>
        {error && <p className="error">{error}</p>}

        {results && (
          <table className="summary" style={{ marginTop: 12 }}>
            <tbody>
              {results.map((r) => (
                <tr key={r.leadId}>
                  <td><span className={`chip ${r.success ? 'ok' : 'err'}`}>{r.success ? 'converted' : 'failed'}</span></td>
                  <td style={{ width: '100%' }}><code>{r.leadId}</code>{!r.success && <span className="error"> — {r.errors}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <ConfirmDialog
        open={!!confirm}
        danger
        title={confirm === 'prod' ? 'Convert leads in PRODUCTION?' : 'Convert leads'}
        confirmLabel={confirm === 'prod' ? 'Yes, convert in production' : 'Convert'}
        busy={busy}
        onConfirm={() => run(prod)}
        onCancel={() => { setConfirm(null); setProd(false); }}
      >
        {confirm === 'prod' ? (
          <>⚠️ <strong>{orgLabel}</strong> is a <strong>PRODUCTION</strong> org. Convert {selected.size} lead(s)? This changes data.</>
        ) : (
          <>Convert {selected.size} lead(s) in <strong>{orgLabel}</strong>? This creates Accounts/Contacts/Opportunities and can't be undone.</>
        )}
      </ConfirmDialog>
    </>
  );
}
