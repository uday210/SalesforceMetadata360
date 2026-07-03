import React, { useEffect, useMemo, useState } from 'react';
import SearchableSelect from './SearchableSelect.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import { api } from '../api';

export default function AdminTools({ orgs, baseOrg, only }) {
  const [mode, setMode] = useState(only || 'object'); // 'object' | 'access'
  const [orgId, setOrgId] = useState('');
  const [error, setError] = useState(null);
  const [confirm, setConfirm] = useState(null); // pending action closure or null
  const [prod, setProd] = useState(false);

  useEffect(() => {
    if (!orgId && orgs.length) setOrgId((orgs.find((o) => o.isBase) || orgs[0]).id);
  }, [orgs]);

  // --- Create object state ---
  const [obj, setObj] = useState({ name: '', label: '', pluralLabel: '', nameType: 'Text' });
  const [objResult, setObjResult] = useState(null);

  // --- Field access state ---
  const [objects, setObjects] = useState([]);
  const [accObject, setAccObject] = useState('');
  const [fields, setFields] = useState([]);
  const [accField, setAccField] = useState('');
  const [parents, setParents] = useState([]);
  const [selectedParents, setSelectedParents] = useState(() => new Set());
  const [parentFilter, setParentFilter] = useState('');
  const [parentKind, setParentKind] = useState('all'); // 'all' | 'profiles' | 'permsets'
  const [read, setRead] = useState(true);
  const [edit, setEdit] = useState(false);
  const [accResult, setAccResult] = useState(null);
  const [busy, setBusy] = useState(false);

  const orgLabel = orgs.find((o) => o.id === orgId)?.label || '';

  // Load objects + permission parents for the access tab.
  useEffect(() => {
    if (!orgId || mode !== 'access') return;
    setObjects([]);
    setAccObject('');
    setParents([]);
    setSelectedParents(new Set());
    api.inventoryObjects(orgId).then((d) => setObjects(d.objects.map((o) => o.name))).catch((e) => setError(e.message));
    api.permissionParents(orgId).then((d) => setParents(d.parents)).catch((e) => setError(e.message));
  }, [orgId, mode]);

  useEffect(() => {
    if (!orgId || !accObject) return;
    setFields([]);
    setAccField('');
    api
      .inventoryFields(orgId, accObject)
      .then((d) => setFields(d.fields.map((f) => f.name)))
      .catch((e) => setError(e.message));
  }, [accObject]);

  const visibleParents = useMemo(() => {
    const q = parentFilter.trim().toLowerCase();
    return parents.filter((p) => {
      if (parentKind === 'profiles' && p.type !== 'Profile') return false;
      if (parentKind === 'permsets' && p.type === 'Profile') return false;
      if (q && !p.label.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [parents, parentFilter, parentKind]);

  function toggleParent(id) {
    setSelectedParents((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }

  // Generic runner with production-confirm handling.
  async function run(fn, onDone) {
    setError(null);
    setBusy(true);
    try {
      const r = await fn(prod);
      onDone(r);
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

  function createObject() {
    run(
      (confirmProduction) => api.createObject({ orgId, ...obj, confirmProduction }),
      (r) => setObjResult(r)
    );
  }
  function updateAccess() {
    run(
      (confirmProduction) =>
        api.updateFieldPermissions({
          orgId,
          object: accObject,
          field: accField,
          parentIds: [...selectedParents],
          read,
          edit,
          confirmProduction,
        }),
      (r) => setAccResult(r.results)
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
        <div className="pickers" style={{ marginTop: 4 }}>
          {!only && (
            <label>
              Action
              <div className="mode-toggle">
                <button className={mode === 'object' ? 'active' : ''} onClick={() => setMode('object')}>
                  Create object
                </button>
                <button className={mode === 'access' ? 'active' : ''} onClick={() => setMode('access')}>
                  Field access
                </button>
              </div>
            </label>
          )}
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
        {error && <p className="error">{error}</p>}
      </section>

      {mode === 'object' && (
        <section className="panel">
          <h2>New custom object</h2>
          <div className="pickers">
            <label>
              Label
              <input value={obj.label} onChange={(e) => setObj({ ...obj, label: e.target.value })} placeholder="Invoice" />
            </label>
            <label>
              Plural label
              <input value={obj.pluralLabel} onChange={(e) => setObj({ ...obj, pluralLabel: e.target.value })} placeholder="Invoices" />
            </label>
            <label>
              API Name
              <input value={obj.name} onChange={(e) => setObj({ ...obj, name: e.target.value })} placeholder="Invoice__c" />
            </label>
            <label>
              Name field
              <select value={obj.nameType} onChange={(e) => setObj({ ...obj, nameType: e.target.value })}>
                <option value="Text">Text</option>
                <option value="AutoNumber">Auto Number</option>
              </select>
            </label>
            <button onClick={() => setConfirm('object')} disabled={!obj.label || busy}>
              Create object in {orgLabel}
            </button>
          </div>
          {objResult && (
            <p className="ok-banner">✓ Created <code>{objResult.fullName}</code> in {orgLabel}.</p>
          )}
        </section>
      )}

      {mode === 'access' && (
        <section className="panel">
          <h2>Field permissions (field-level security)</h2>
          <p className="muted">
            Grant or revoke <strong>Read</strong> / <strong>Edit</strong> access to a field for the profiles and
            permission sets you select. Check Read/Edit below, choose which profiles/permission sets to apply it
            to, then Update.
          </p>
          <div className="pickers">
            <label>
              Object
              <SearchableSelect options={objects} value={accObject} onChange={setAccObject} placeholder="Search object…" />
            </label>
            <label>
              Field
              <SearchableSelect options={fields} value={accField} onChange={setAccField} placeholder="Search field…" disabled={!accObject} />
            </label>
            <label className="check" style={{ alignSelf: 'center' }}>
              <input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} /> Read
            </label>
            <label className="check" style={{ alignSelf: 'center' }}>
              <input type="checkbox" checked={edit} onChange={(e) => setEdit(e.target.checked)} /> Edit
            </label>
          </div>

          {accField && (
            <>
              <div className="panel-head" style={{ marginTop: 12 }}>
                <h3 style={{ margin: 0 }}>
                  Profiles & permission sets{' '}
                  <span className="muted">({selectedParents.size} selected)</span>
                </h3>
                <span>
                  <button className="link" onClick={() => setSelectedParents(new Set(visibleParents.map((p) => p.id)))}>
                    select all
                  </button>
                  <button className="link" onClick={() => setSelectedParents(new Set())}>
                    clear
                  </button>
                </span>
              </div>
              <div className="struct-head">
                <div className="seg">
                  <button className={parentKind === 'all' ? 'active' : ''} onClick={() => setParentKind('all')}>
                    Both
                  </button>
                  <button className={parentKind === 'profiles' ? 'active' : ''} onClick={() => setParentKind('profiles')}>
                    Profiles
                  </button>
                  <button className={parentKind === 'permsets' ? 'active' : ''} onClick={() => setParentKind('permsets')}>
                    Permission sets
                  </button>
                </div>
                <input placeholder="Filter…" value={parentFilter} onChange={(e) => setParentFilter(e.target.value)} />
              </div>
              <div className="pick-list">
                {visibleParents.map((p) => (
                  <label key={p.id} className="pick-item">
                    <input type="checkbox" checked={selectedParents.has(p.id)} onChange={() => toggleParent(p.id)} />
                    {p.label} <span className="tag">{p.type}</span>
                  </label>
                ))}
              </div>
              <div className="diff-toolbar">
                <button onClick={() => setConfirm('access')} disabled={!selectedParents.size || busy}>
                  Set {read ? 'Read' : ''}
                  {read && edit ? '+' : ''}
                  {edit ? 'Edit' : ''}
                  {!read && !edit ? 'no access' : ''} on {selectedParents.size} in {orgLabel}
                </button>
              </div>
              {accResult && (
                <table className="summary">
                  <tbody>
                    {accResult.map((r) => (
                      <tr key={r.parentId}>
                        <td>
                          <span className={`chip ${r.success ? 'ok' : 'err'}`}>{r.success ? 'updated' : 'failed'}</span>
                        </td>
                        <td style={{ width: '100%' }}>
                          {parents.find((p) => p.id === r.parentId)?.label || r.parentId}
                          {!r.success && <span className="error"> — {r.errors}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </section>
      )}

      <ConfirmDialog
        open={!!confirm}
        danger={confirm === 'prod'}
        title={confirm === 'prod' ? 'Write to PRODUCTION?' : mode === 'object' ? 'Create object' : 'Update field access'}
        confirmLabel={confirm === 'prod' ? 'Yes, proceed in production' : 'Proceed'}
        busy={busy}
        onConfirm={() => (mode === 'object' ? createObject() : updateAccess())}
        onCancel={() => { setConfirm(null); setProd(false); }}
      >
        {confirm === 'prod' ? (
          <>⚠️ <strong>{orgLabel}</strong> is a <strong>PRODUCTION</strong> org. Proceed?</>
        ) : (
          <>Proceed with this change in <strong>{orgLabel}</strong>?</>
        )}
      </ConfirmDialog>
    </>
  );
}
