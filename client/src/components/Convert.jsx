import React, { useEffect, useState } from 'react';
import SearchableSelect from './SearchableSelect.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import { api } from '../api';

export default function Convert({ orgs, baseOrg }) {
  const [mode, setMode] = useState('p2ps'); // 'p2ps' | 'ps2p'
  const [orgId, setOrgId] = useState('');
  const [profiles, setProfiles] = useState([]);
  const [permsets, setPermsets] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null); // null | 'confirm' | 'prod'
  const [prod, setProd] = useState(false);
  const [result, setResult] = useState(null);

  // profile -> permset
  const [srcProfile, setSrcProfile] = useState('');
  const [newName, setNewName] = useState('');
  // permset -> profile
  const [srcPermset, setSrcPermset] = useState('');
  const [dstProfile, setDstProfile] = useState('');

  useEffect(() => {
    if (!orgId && orgs.length) setOrgId((orgs.find((o) => o.isBase) || orgs[0]).id);
  }, [orgs]);

  useEffect(() => {
    if (!orgId) return;
    setError(null);
    setResult(null);
    api.components('Profile', orgId).then((d) => setProfiles(d.components)).catch((e) => setError(e.message));
    api.components('PermissionSet', orgId).then((d) => setPermsets(d.components)).catch(() => {});
  }, [orgId]);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const r =
        mode === 'p2ps'
          ? await api.profileToPermset({ orgId, profileName: srcProfile, newName, confirmProduction: prod })
          : await api.permsetToProfile({ orgId, permSetName: srcPermset, profileName: dstProfile, confirmProduction: prod });
      setResult(r);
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
  const canRun = mode === 'p2ps' ? srcProfile && newName.trim() : srcPermset && dstProfile;

  return (
    <>
      <section className="panel">
        <h2>Profile ↔ Permission Set</h2>
        <div className="pickers" style={{ marginTop: 8 }}>
          <label>
            Direction
            <div className="mode-toggle">
              <button className={mode === 'p2ps' ? 'active' : ''} onClick={() => setMode('p2ps')}>
                Profile → new Permission Set
              </button>
              <button className={mode === 'ps2p' ? 'active' : ''} onClick={() => setMode('ps2p')}>
                Permission Set → Profile
              </button>
            </div>
          </label>
          <label>
            Org
            <select value={orgId} onChange={(e) => setOrgId(e.target.value)}>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                  {o.isBase ? ' (base)' : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="muted">
          {mode === 'p2ps'
            ? 'Creates a NEW permission set from a profile’s transferable grants (object/field/system/Apex/tab/app/record-type access). Login hours, IP ranges and layout assignments do not transfer.'
            : 'Merges a permission set’s grants INTO an existing profile (additive — only turns access on, never off).'}
        </p>
      </section>

      <section className="panel">
        {mode === 'p2ps' ? (
          <div className="pickers">
            <label>
              Source profile
              <SearchableSelect options={profiles} value={srcProfile} onChange={setSrcProfile} placeholder="Search a profile…" />
            </label>
            <label>
              New permission set name
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Sales_Rep_Access" />
            </label>
            <button onClick={() => setConfirm('confirm')} disabled={!canRun || busy}>
              Convert in {orgLabel}
            </button>
          </div>
        ) : (
          <div className="pickers">
            <label>
              Source permission set
              <SearchableSelect options={permsets} value={srcPermset} onChange={setSrcPermset} placeholder="Search a permission set…" />
            </label>
            <label>
              Target profile
              <SearchableSelect options={profiles} value={dstProfile} onChange={setDstProfile} placeholder="Search a profile…" />
            </label>
            <button className="danger-btn" onClick={() => setConfirm('confirm')} disabled={!canRun || busy}>
              Merge into profile in {orgLabel}
            </button>
          </div>
        )}
        {error && <p className="error">{error}</p>}

        <ConfirmDialog
          open={!!confirm}
          danger={confirm === 'prod' || mode === 'ps2p'}
          title={confirm === 'prod' ? 'Write to PRODUCTION?' : mode === 'p2ps' ? 'Create permission set' : 'Merge into profile'}
          confirmLabel={confirm === 'prod' ? 'Yes, proceed in production' : 'Proceed'}
          busy={busy}
          onConfirm={run}
          onCancel={() => { setConfirm(null); setProd(false); }}
        >
          {confirm === 'prod' ? (
            <>⚠️ <strong>{orgLabel}</strong> is a <strong>PRODUCTION</strong> org. Proceed?</>
          ) : mode === 'p2ps' ? (
            <>Create permission set <code>{newName}</code> from profile <strong>{srcProfile}</strong>?</>
          ) : (
            <>⚠️ Merge permission set <strong>{srcPermset}</strong> into profile <strong>{dstProfile}</strong>? This modifies the profile.</>
          )}
        </ConfirmDialog>

        {result && (
          <p className="ok-banner">
            ✓ {mode === 'p2ps' ? 'Created' : 'Updated'} <code>{result.fullName}</code> — objects {result.counts.objects},
            fields {result.counts.fields}, system {result.counts.system}, apex {result.counts.apex}
            {result.counts.pages != null ? `, pages ${result.counts.pages}` : ''}.
          </p>
        )}
      </section>
    </>
  );
}
