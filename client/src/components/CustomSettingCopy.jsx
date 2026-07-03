import React, { useEffect, useMemo, useState } from 'react';
import SearchableSelect from './SearchableSelect.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import { api } from '../api';

export default function CustomSettingCopy({ orgs, baseOrg }) {
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [settings, setSettings] = useState([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [prod, setProd] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (orgs.length === 0) return;
    const base = (orgs.find((o) => o.isBase) || orgs[0]).id;
    setSourceId((s) => s || base);
    setTargetId((t) => t || (orgs.find((o) => o.id !== base) || {}).id || '');
  }, [orgs]);

  useEffect(() => {
    if (!sourceId) return;
    setSettings([]);
    setName('');
    api.customSettings(sourceId).then((d) => setSettings(d.settings)).catch((e) => setError(e.message));
  }, [sourceId]);

  const names = useMemo(() => settings.map((s) => s.name), [settings]);
  const orgLabel = (id) => orgs.find((o) => o.id === id)?.label || '';
  const canRun = sourceId && targetId && sourceId !== targetId && name;

  async function run(confirmProduction) {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const r = await api.copyCustomSetting({ sourceOrgId: sourceId, targetOrgId: targetId, name, confirmProduction });
      setResult(r);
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

  return (
    <>
      <section className="panel">
        <h2>Copy custom setting data</h2>
        <p className="muted">
          Copies a custom setting's <strong>records</strong> (values) from one org to another — the definition is a
          separate step (clone the <code>CustomObject</code> in Clone / Delete or Package deploy first). List settings
          sync by Name; hierarchy settings copy the <strong>org-default</strong> value only.
        </p>
        <div className="pickers" style={{ marginTop: 12 }}>
          <label>
            From (source)
            <select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>{o.label}{o.isBase ? ' (base)' : ''}</option>
              ))}
            </select>
          </label>
          <label>
            To (target)
            <select value={targetId} onChange={(e) => setTargetId(e.target.value)}>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>{o.label}{o.isBase ? ' (base)' : ''}</option>
              ))}
            </select>
          </label>
          <label>
            Custom setting {settings.length > 0 && <span className="muted">({settings.length})</span>}
            <SearchableSelect options={names} value={name} onChange={setName} placeholder="Search a custom setting…" />
          </label>
          <button onClick={() => setConfirm(true)} disabled={!canRun || busy}>
            {busy ? 'Copying…' : `Copy → ${orgLabel(targetId)}`}
          </button>
        </div>
        {sourceId === targetId && <p className="error">Source and target must differ.</p>}
        {error && <p className="error">{error}</p>}

        {result && (
          <p className="ok-banner">
            ✓ {result.type} setting — inserted {result.inserted}, updated {result.updated}
            {result.skipped ? `, skipped ${result.skipped}` : ''} (of {result.total} source row{result.total === 1 ? '' : 's'}).
            {result.errors.length > 0 && <span className="error"> {result.errors.length} error(s): {result.errors.join('; ')}</span>}
          </p>
        )}
      </section>

      <ConfirmDialog
        open={confirm}
        danger={prod}
        title={prod ? 'Write data to PRODUCTION?' : 'Copy custom setting data'}
        confirmLabel={prod ? 'Yes, copy in production' : 'Copy'}
        busy={busy}
        onConfirm={() => run(prod)}
        onCancel={() => { setConfirm(false); setProd(false); }}
      >
        {prod ? (
          <>⚠️ <strong>{orgLabel(targetId)}</strong> is a <strong>PRODUCTION</strong> org. Copy <code>{name}</code> records into it?</>
        ) : (
          <>Copy <code>{name}</code> records from <strong>{orgLabel(sourceId)}</strong> to <strong>{orgLabel(targetId)}</strong>? This inserts/updates data.</>
        )}
      </ConfirmDialog>
    </>
  );
}
