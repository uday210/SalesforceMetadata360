import React, { useEffect, useState } from 'react';
import SearchableSelect from './SearchableSelect.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import { api } from '../api';

export default function DocGen({ orgs, baseOrg, ai }) {
  const [orgId, setOrgId] = useState('');
  const [objects, setObjects] = useState([]);
  const [object, setObject] = useState('');
  const [includeDocumented, setIncludeDocumented] = useState(false);
  const [applyDesc, setApplyDesc] = useState(true);
  const [applyHelp, setApplyHelp] = useState(true);
  const [items, setItems] = useState([]); // {fullName, label, description, helpText, include}
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [prod, setProd] = useState(false);
  const [results, setResults] = useState(null);

  useEffect(() => {
    if (!orgId && orgs.length) setOrgId((orgs.find((o) => o.isBase) || orgs[0]).id);
  }, [orgs]);

  useEffect(() => {
    if (!orgId) return;
    setObject('');
    setItems([]);
    setResults(null);
    api.inventoryObjects(orgId).then((d) => setObjects(d.objects.map((o) => o.name))).catch(() => {});
  }, [orgId]);

  const orgLabel = (id) => orgs.find((o) => o.id === id)?.label || '';

  async function generate() {
    setBusy('gen');
    setError(null);
    setItems([]);
    setNote('');
    setResults(null);
    try {
      const d = await api.aiDocument({ orgId, object, includeDocumented });
      setItems((d.items || []).map((it) => ({ ...it, include: true })));
      if (d.note) setNote(d.note);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  const update = (i, key, val) => setItems((xs) => xs.map((it, j) => (j === i ? { ...it, [key]: val } : it)));
  const chosen = items.filter((it) => it.include);
  const applyParts = [applyDesc && 'descriptions', applyHelp && 'help text'].filter(Boolean).join(' & ') || 'nothing';

  async function apply(confirmProduction) {
    setBusy('apply');
    setError(null);
    setResults(null);
    try {
      // Only send the fields the user chose to write; an omitted key is left untouched in the org.
      const payload = chosen.map((it) => ({
        fullName: it.fullName,
        ...(applyDesc ? { description: it.description } : {}),
        ...(applyHelp ? { helpText: it.helpText } : {}),
      }));
      const d = await api.aiApplyDocs({ orgId, object, items: payload, confirmProduction });
      setResults(d.results);
      setConfirm(false);
      setProd(false);
    } catch (e) {
      if (e.data?.needsProductionConfirm) {
        setProd(true);
        setConfirm(true);
      } else {
        setError(e.message);
        setConfirm(false);
      }
    } finally {
      setBusy('');
    }
  }

  if (!ai) {
    return (
      <section className="panel">
        <h2>Doc generator ✨</h2>
        <p className="muted">
          AI is not configured. Set <code>ANTHROPIC_API_KEY</code> in <code>server/.env</code> and restart to enable this.
        </p>
      </section>
    );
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
        <h2>Doc generator ✨</h2>
        <p className="muted">
          Claude drafts a <strong>description</strong> and <strong>inline help text</strong> for an object's custom
          fields. Review and edit the suggestions, then apply them to the org. By default only fields missing help text
          are included.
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
            Object
            <SearchableSelect options={objects} value={object} onChange={setObject} placeholder="Search an object…" />
          </label>
          <label className="check" style={{ alignSelf: 'end' }}>
            <input type="checkbox" checked={includeDocumented} onChange={(e) => setIncludeDocumented(e.target.checked)} />
            Include already-documented fields
          </label>
          <button onClick={generate} disabled={busy === 'gen' || !object}>
            {busy === 'gen' ? 'Generating…' : '✨ Generate docs'}
          </button>
        </div>
        {note && <p className="muted">{note}</p>}
        {error && <p className="error">{error}</p>}
      </section>

      {items.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h2>{items.length} field{items.length === 1 ? '' : 's'} <span className="muted">({chosen.length} selected)</span></h2>
            <div className="ai-actions">
              <label className="check">
                <input type="checkbox" checked={applyDesc} onChange={(e) => setApplyDesc(e.target.checked)} /> Descriptions
              </label>
              <label className="check">
                <input type="checkbox" checked={applyHelp} onChange={(e) => setApplyHelp(e.target.checked)} /> Help text
              </label>
              <button onClick={() => setConfirm(true)} disabled={busy === 'apply' || chosen.length === 0 || (!applyDesc && !applyHelp)}>
                {busy === 'apply' ? 'Applying…' : `Apply ${chosen.length} → ${orgLabel(orgId)}`}
              </button>
            </div>
          </div>
          {!applyDesc && !applyHelp && <p className="muted">Select at least one of Descriptions / Help text to apply.</p>}
          <table className="inv-table">
            <thead>
              <tr>
                <th></th>
                <th>Field</th>
                <th>Description</th>
                <th>Help text</th>
                {results && <th>Result</th>}
              </tr>
            </thead>
            <tbody>
              {items.map((it, i) => {
                const r = results?.find((x) => x.fullName === it.fullName);
                return (
                  <tr key={it.fullName}>
                    <td><input type="checkbox" checked={!!it.include} onChange={(e) => update(i, 'include', e.target.checked)} /></td>
                    <td className="path"><code>{it.fullName}</code><div className="muted">{it.label}</div></td>
                    <td>
                      <textarea className="doc-cell" rows={2} value={it.description || ''} onChange={(e) => update(i, 'description', e.target.value)} />
                    </td>
                    <td>
                      <textarea className="doc-cell" rows={2} value={it.helpText || ''} onChange={(e) => update(i, 'helpText', e.target.value)} />
                    </td>
                    {results && (
                      <td>
                        {r ? (
                          r.success ? <span className="chip">✓ saved</span> : <span className="chip err" title={r.errors}>failed</span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {results && (
            <p className="ok-banner" style={{ marginTop: 10 }}>
              ✓ Applied — {results.filter((r) => r.success).length} saved
              {results.some((r) => !r.success) && <span className="error"> · {results.filter((r) => !r.success).length} failed</span>}
            </p>
          )}
        </section>
      )}

      <ConfirmDialog
        open={confirm}
        danger={prod}
        title={prod ? 'Write to PRODUCTION?' : 'Apply field documentation'}
        confirmLabel={prod ? 'Yes, apply in production' : 'Apply'}
        busy={busy === 'apply'}
        onConfirm={() => apply(prod)}
        onCancel={() => { setConfirm(false); setProd(false); }}
      >
        {prod ? (
          <>⚠️ <strong>{orgLabel(orgId)}</strong> is a <strong>PRODUCTION</strong> org. Update {applyParts} on {chosen.length} field(s)?</>
        ) : (
          <>Update {applyParts} on {chosen.length} field(s) in <strong>{orgLabel(orgId)}</strong>?</>
        )}
      </ConfirmDialog>
    </>
  );
}
