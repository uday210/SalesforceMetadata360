import React, { useEffect, useMemo, useState } from 'react';
import SearchableSelect from './SearchableSelect.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import { api } from '../api';

const MODES = [
  ['fields', 'Update fields'],
  ['validation', 'Validation rule'],
  ['listview', 'List view fields'],
  ['clone', 'Clone field'],
  ['cloneobj', 'Clone object'],
  ['recordtype', 'Record type'],
  ['reporttype', 'Report type fields'],
  ['workflow', 'Workflow rule'],
];

export default function UpdateTools({ orgs, baseOrg }) {
  const [mode, setMode] = useState('fields');
  const [orgId, setOrgId] = useState('');
  const [objects, setObjects] = useState([]);
  const [object, setObject] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [prod, setProd] = useState(false);
  const [confirm, setConfirm] = useState(null); // pending run fn description
  const [result, setResult] = useState(null);

  // fields mode
  const [rows, setRows] = useState([]);
  // validation mode
  const [vr, setVr] = useState({ name: '', active: true, formula: '', message: '', errorField: '', description: '' });
  const [vrList, setVrList] = useState([]);
  const [selectedVr, setSelectedVr] = useState('');
  // listview mode
  const [views, setViews] = useState([]);
  const [allFields, setAllFields] = useState([]);
  const [lvView, setLvView] = useState('');
  const [lvColumns, setLvColumns] = useState([]);
  const [lvRemove, setLvRemove] = useState(() => new Set());
  const [lvAdd, setLvAdd] = useState([]);
  const [lvManual, setLvManual] = useState('');
  // clone mode
  const [fieldNames, setFieldNames] = useState([]);
  const [srcField, setSrcField] = useState('');
  const [cloneName, setCloneName] = useState('');
  const [cloneTarget, setCloneTarget] = useState('');
  // clone object
  const [newObjName, setNewObjName] = useState('');
  // record type
  const [recordTypes, setRecordTypes] = useState([]);
  const [rtName, setRtName] = useState('');
  const [rt, setRt] = useState({ label: '', description: '', active: true });
  // report type
  const [reportTypes, setReportTypes] = useState([]);
  const [rtype, setRtype] = useState('');
  const [rtFields, setRtFields] = useState('');
  // workflow
  const [workflows, setWorkflows] = useState([]);
  const [wfName, setWfName] = useState('');
  const [wfActive, setWfActive] = useState(true);

  useEffect(() => {
    if (!orgId && orgs.length) setOrgId((orgs.find((o) => o.isBase) || orgs[0]).id);
  }, [orgs]);

  useEffect(() => {
    if (!orgId) return;
    setObject('');
    setResult(null);
    api.inventoryObjects(orgId).then((d) => setObjects(d.objects.map((o) => o.name))).catch((e) => setError(e.message));
  }, [orgId]);

  useEffect(() => {
    if (!orgId || !object) return;
    setResult(null);
    if (mode === 'fields' || mode === 'clone') {
      api.inventoryFields(orgId, object).then((d) => {
        const custom = d.fields.filter((f) => f.custom);
        setRows(custom.map((f) => ({ name: f.name, label: f.label, length: f.length, inlineHelpText: f.helpText, required: f.required })));
        setFieldNames(custom.map((f) => f.name));
      }).catch((e) => setError(e.message));
    }
    if (mode === 'listview') {
      setLvView('');
      setLvColumns([]);
      setLvRemove(new Set());
      setLvAdd([]);
      api.components('ListView', orgId).then((d) => setViews(d.components.filter((c) => c.startsWith(object + '.')))).catch((e) => setError(e.message));
      api.inventoryFields(orgId, object).then((d) => setAllFields(d.fields.map((f) => f.name))).catch(() => {});
    }
    if (mode === 'validation') {
      setSelectedVr('');
      setVr({ name: '', active: true, formula: '', message: '', errorField: '', description: '' });
      api.components('ValidationRule', orgId).then((d) => setVrList(d.components.filter((c) => c.startsWith(object + '.')))).catch((e) => setError(e.message));
    }
    if (mode === 'recordtype') {
      setRtName('');
      api.components('RecordType', orgId).then((d) => setRecordTypes(d.components.filter((c) => c.startsWith(object + '.')))).catch((e) => setError(e.message));
    }
    if (mode === 'workflow') {
      setWfName('');
      api.components('WorkflowRule', orgId).then((d) => setWorkflows(d.components.filter((c) => c.startsWith(object + '.')))).catch((e) => setError(e.message));
    }
  }, [orgId, object, mode]);

  // Report types are not object-scoped by name; load all for the org.
  useEffect(() => {
    if (orgId && mode === 'reporttype') {
      api.components('ReportType', orgId).then((d) => setReportTypes(d.components)).catch((e) => setError(e.message));
    }
  }, [orgId, mode]);

  // Load a list view's current columns when selected.
  useEffect(() => {
    if (!orgId || !lvView) return;
    setLvRemove(new Set());
    setLvAdd([]);
    api.listViewColumns(orgId, lvView).then((d) => setLvColumns(d.columns)).catch((e) => setError(e.message));
  }, [lvView]);

  function selectVr(fullName) {
    setSelectedVr(fullName);
    if (!fullName) {
      setVr({ name: '', active: true, formula: '', message: '', errorField: '', description: '' });
      return;
    }
    const ruleName = fullName.split('.').slice(1).join('.');
    api.readValidationRule(orgId, fullName).then((d) => {
      const r = d.rule || {};
      setVr({ name: ruleName, active: r.active !== false, formula: r.formula || '', message: r.message || '', errorField: r.errorField || '', description: r.description || '' });
    }).catch((e) => setError(e.message));
  }

  const orgLabel = orgs.find((o) => o.id === orgId)?.label || '';
  const objectNames = useMemo(() => objects, [objects]);

  async function run(fn) {
    setBusy(true);
    setError(null);
    try {
      const r = await fn(prod);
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

  function doFields() {
    const updates = rows.map((r) => ({
      fullName: `${object}.${r.name}`,
      label: r.label,
      length: r.length,
      inlineHelpText: r.inlineHelpText,
      required: r.required,
    }));
    run((confirmProduction) => api.updateFields({ orgId, updates, confirmProduction }).then((d) => ({ list: d.results })));
  }
  function doValidation() {
    run((confirmProduction) =>
      api.upsertValidationRule({ orgId, object, ...vr, confirmProduction }).then((r) => ({ one: r }))
    );
  }
  function doListView() {
    run((confirmProduction) =>
      api
        .updateListViewColumns({ orgId, views: [lvView], addFields: lvAdd, removeFields: [...lvRemove], confirmProduction })
        .then((d) => ({ list: d.results }))
    );
  }
  function doClone() {
    run((confirmProduction) =>
      api
        .cloneField({ orgId, sourceFullName: `${object}.${srcField}`, newName: cloneName, targetObject: cloneTarget || object, confirmProduction })
        .then((r) => ({ one: r }))
    );
  }

  function doCloneObj() {
    run((confirmProduction) =>
      api.cloneObject({ orgId, sourceObj: object, newName: newObjName, confirmProduction }).then((r) => ({ list: [...r.object, ...(r.fields || [])] }))
    );
  }
  function doRecordType() {
    run((confirmProduction) => api.updateRecordType({ orgId, fullName: rtName, ...rt, confirmProduction }).then((r) => ({ one: r })));
  }
  function doReportType() {
    const fields = rtFields.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
    run((confirmProduction) => api.addReportTypeColumns({ orgId, reportType: rtype, table: object, fields, confirmProduction }).then((r) => ({ one: r })));
  }
  function doWorkflow() {
    run((confirmProduction) => api.updateWorkflow({ orgId, fullName: wfName, active: wfActive, confirmProduction }).then((r) => ({ one: r })));
  }

  const runners = {
    fields: doFields,
    validation: doValidation,
    listview: doListView,
    clone: doClone,
    cloneobj: doCloneObj,
    recordtype: doRecordType,
    reporttype: doReportType,
    workflow: doWorkflow,
  };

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
        <h2>Update metadata</h2>
        <div className="seg" style={{ marginTop: 8 }}>
          {MODES.map(([k, label]) => (
            <button key={k} className={mode === k ? 'active' : ''} onClick={() => { setMode(k); setResult(null); }}>
              {label}
            </button>
          ))}
        </div>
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
            <SearchableSelect options={objectNames} value={object} onChange={setObject} placeholder="Search an object…" />
          </label>
        </div>
        {error && <p className="error">{error}</p>}
      </section>

      {object && mode === 'fields' && (
        <section className="panel">
          <div className="panel-head">
            <h2>Edit custom fields on {object}</h2>
            <button onClick={() => setConfirm('go')} disabled={!rows.length || busy}>Update {rows.length} fields</button>
          </div>
          <div className="struct-wrap">
            <table className="struct-table inv-table">
              <thead><tr><th>API name</th><th>Label</th><th>Length</th><th>Help text</th><th>Required</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.name}>
                    <td className="path">{r.name}</td>
                    <td><input value={r.label || ''} onChange={(e) => setRows((rs) => rs.map((x, j) => j === i ? { ...x, label: e.target.value } : x))} /></td>
                    <td><input style={{ width: 80 }} value={r.length || ''} onChange={(e) => setRows((rs) => rs.map((x, j) => j === i ? { ...x, length: e.target.value } : x))} /></td>
                    <td><input value={r.inlineHelpText || ''} onChange={(e) => setRows((rs) => rs.map((x, j) => j === i ? { ...x, inlineHelpText: e.target.value } : x))} /></td>
                    <td style={{ textAlign: 'center' }}><input type="checkbox" checked={!!r.required} onChange={(e) => setRows((rs) => rs.map((x, j) => j === i ? { ...x, required: e.target.checked } : x))} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {object && mode === 'validation' && (
        <section className="panel">
          <h2>Validation rules on {object}</h2>
          <div className="pickers">
            <label>
              Edit existing (or create new)
              <select value={selectedVr} onChange={(e) => selectVr(e.target.value)}>
                <option value="">➕ New rule…</option>
                {vrList.map((v) => (
                  <option key={v} value={v}>{v.split('.').slice(1).join('.')}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="pickers" style={{ marginTop: 10 }}>
            <label>Rule name<input value={vr.name} onChange={(e) => setVr({ ...vr, name: e.target.value })} placeholder="Amount_Required" disabled={!!selectedVr} /></label>
            <label className="check" style={{ alignSelf: 'flex-end' }}><input type="checkbox" checked={vr.active} onChange={(e) => setVr({ ...vr, active: e.target.checked })} /> Active</label>
            <label>Error location field (optional)<input value={vr.errorField} onChange={(e) => setVr({ ...vr, errorField: e.target.value })} placeholder="e.g. Amount__c" /></label>
          </div>
          <label style={{ display: 'block', marginTop: 10, fontSize: 13, fontWeight: 600 }}>Error condition formula
            <textarea rows={3} style={{ width: '100%', marginTop: 6 }} value={vr.formula} onChange={(e) => setVr({ ...vr, formula: e.target.value })} placeholder="ISBLANK(Amount__c)" />
          </label>
          <label style={{ display: 'block', marginTop: 10, fontSize: 13, fontWeight: 600 }}>Error message
            <input style={{ width: '100%', marginTop: 6 }} value={vr.message} onChange={(e) => setVr({ ...vr, message: e.target.value })} placeholder="Amount is required" />
          </label>
          <div className="diff-toolbar">
            <button onClick={() => setConfirm('go')} disabled={!vr.name || !vr.formula || !vr.message || busy}>Save rule</button>
          </div>
        </section>
      )}

      {object && mode === 'listview' && (
        <section className="panel">
          <h2>List view columns on {object}</h2>
          <div className="pickers">
            <label>List view<SearchableSelect options={views} value={lvView} onChange={setLvView} placeholder="Search a list view…" /></label>
          </div>

          {lvView && (
            <>
              <h3 style={{ margin: '16px 0 6px', fontSize: 14 }}>Current columns</h3>
              <div className="lv-cols">
                {lvColumns.map((c) => (
                  <span key={c} className={`chip ${lvRemove.has(c) ? 'err' : ''}`}>
                    {c}
                    <button
                      className="lv-x"
                      title={lvRemove.has(c) ? 'keep' : 'remove'}
                      onClick={() => setLvRemove((s) => { const n = new Set(s); n.has(c) ? n.delete(c) : n.add(c); return n; })}
                    >
                      {lvRemove.has(c) ? '↺' : '✕'}
                    </button>
                  </span>
                ))}
                {lvColumns.length === 0 && <span className="muted">No columns.</span>}
              </div>

              {lvAdd.length > 0 && (
                <>
                  <h3 style={{ margin: '14px 0 6px', fontSize: 14 }}>Adding</h3>
                  <div className="lv-cols">
                    {lvAdd.map((f) => (
                      <span key={f} className="chip ok">
                        {f}
                        <button className="lv-x" onClick={() => setLvAdd((a) => a.filter((x) => x !== f))}>✕</button>
                      </span>
                    ))}
                  </div>
                </>
              )}

              <div className="pickers" style={{ marginTop: 14 }}>
                <label>
                  Add a field
                  <SearchableSelect
                    options={allFields}
                    value=""
                    onChange={(f) => {
                      if (!f) return;
                      // Match the view's existing token style: legacy views use
                      // OBJECT.FIELD (uppercase) for standard fields; custom fields
                      // (__c) use their API name as-is.
                      const dotted = lvColumns.find((c) => c.includes('.'));
                      const token =
                        dotted && !/__c$/i.test(f)
                          ? `${dotted.slice(0, dotted.indexOf('.'))}.${f.toUpperCase()}`
                          : f;
                      setLvAdd((a) => (a.includes(token) ? a : [...a, token]));
                    }}
                    placeholder="Search a field to add…"
                  />
                </label>
                <label>
                  …or add an exact column token
                  <span style={{ display: 'flex', gap: 6 }}>
                    <input
                      value={lvManual}
                      onChange={(e) => setLvManual(e.target.value)}
                      placeholder="e.g. ACCOUNT.RATING"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && lvManual.trim()) {
                          setLvAdd((a) => [...new Set([...a, lvManual.trim()])]);
                          setLvManual('');
                        }
                      }}
                    />
                    <button
                      className="link"
                      onClick={() => { if (lvManual.trim()) { setLvAdd((a) => [...new Set([...a, lvManual.trim()])]); setLvManual(''); } }}
                    >
                      add
                    </button>
                  </span>
                </label>
                <button onClick={() => setConfirm('go')} disabled={(!lvAdd.length && !lvRemove.size) || busy}>
                  Apply to {lvView.split('.').slice(1).join('.')}
                </button>
              </div>
              <p className="muted" style={{ marginTop: 8 }}>
                Standard fields are auto-formatted to match this view's token style (e.g. <code>Industry</code> →{' '}
                <code>ACCOUNT.INDUSTRY</code>). A few legacy tokens don't follow that rule (e.g. Website is{' '}
                <code>ACCOUNT.URL</code>, Phone is <code>ACCOUNT.PHONE1</code>) — for those, copy the exact token from
                the current columns above using the box on the right.
              </p>
            </>
          )}
        </section>
      )}

      {object && mode === 'clone' && (
        <section className="panel">
          <h2>Clone a field on {object}</h2>
          <div className="pickers">
            <label>Source field<SearchableSelect options={fieldNames} value={srcField} onChange={setSrcField} placeholder="Search field…" /></label>
            <label>New field label<input value={cloneName} onChange={(e) => setCloneName(e.target.value)} placeholder="Copy of X" /></label>
            <label>Target object (blank = same)<SearchableSelect options={objectNames} value={cloneTarget} onChange={setCloneTarget} placeholder={object} /></label>
            <button onClick={() => setConfirm('go')} disabled={!srcField || !cloneName || busy}>Clone field</button>
          </div>
        </section>
      )}

      {object && mode === 'cloneobj' && (
        <section className="panel">
          <h2>Duplicate {object}</h2>
          <p className="muted">Creates a new custom object with a copy of this object's fields.</p>
          <div className="pickers">
            <label>New object label<input value={newObjName} onChange={(e) => setNewObjName(e.target.value)} placeholder="Invoice Copy" /></label>
            <button onClick={() => setConfirm('go')} disabled={!newObjName || busy}>Clone object</button>
          </div>
        </section>
      )}

      {object && mode === 'recordtype' && (
        <section className="panel">
          <h2>Update record type on {object}</h2>
          <div className="pickers">
            <label>Record type<SearchableSelect options={recordTypes} value={rtName} onChange={setRtName} placeholder="Search record type…" /></label>
            <label>New label<input value={rt.label} onChange={(e) => setRt({ ...rt, label: e.target.value })} placeholder="(unchanged)" /></label>
            <label className="check" style={{ alignSelf: 'flex-end' }}><input type="checkbox" checked={rt.active} onChange={(e) => setRt({ ...rt, active: e.target.checked })} /> Active</label>
          </div>
          <label style={{ display: 'block', marginTop: 10, fontSize: 13, fontWeight: 600 }}>Description
            <input style={{ width: '100%', marginTop: 6 }} value={rt.description} onChange={(e) => setRt({ ...rt, description: e.target.value })} />
          </label>
          <div className="diff-toolbar"><button onClick={() => setConfirm('go')} disabled={!rtName || busy}>Update record type</button></div>
        </section>
      )}

      {mode === 'reporttype' && (
        <section className="panel">
          <h2>Add fields to a report type</h2>
          <p className="muted">Adds columns to the report type's first section, from the object selected above (the column's table).</p>
          <div className="pickers">
            <label>Report type<SearchableSelect options={reportTypes} value={rtype} onChange={setRtype} placeholder="Search report type…" /></label>
            <label>Fields (API names, comma-separated)<input value={rtFields} onChange={(e) => setRtFields(e.target.value)} placeholder="Field1__c, Field2__c" /></label>
            <button onClick={() => setConfirm('go')} disabled={!rtype || !object || !rtFields || busy}>Add fields</button>
          </div>
          {!object && <p className="muted">Pick the object (table) above whose fields you're adding.</p>}
        </section>
      )}

      {object && mode === 'workflow' && (
        <section className="panel">
          <h2>Activate / deactivate workflow rule on {object}</h2>
          <div className="pickers">
            <label>Workflow rule<SearchableSelect options={workflows} value={wfName} onChange={setWfName} placeholder="Search workflow rule…" /></label>
            <label className="check" style={{ alignSelf: 'flex-end' }}><input type="checkbox" checked={wfActive} onChange={(e) => setWfActive(e.target.checked)} /> Active</label>
            <button onClick={() => setConfirm('go')} disabled={!wfName || busy}>Update workflow</button>
          </div>
        </section>
      )}

      {result && (
        <section className="panel">
          {result.one ? (
            <p className="ok-banner">✓ Saved <code>{result.one.fullName}</code>.</p>
          ) : (
            <table className="summary"><tbody>
              {result.list.map((r) => (
                <tr key={r.fullName}>
                  <td><span className={`chip ${r.success ? 'ok' : 'err'}`}>{r.success ? 'ok' : 'failed'}</span></td>
                  <td style={{ width: '100%' }}><code>{r.fullName}</code>{!r.success && <span className="error"> — {r.errors}</span>}</td>
                </tr>
              ))}
            </tbody></table>
          )}
        </section>
      )}

      <ConfirmDialog
        open={!!confirm}
        danger={confirm === 'prod'}
        title={confirm === 'prod' ? 'Write to PRODUCTION?' : 'Apply changes'}
        confirmLabel={confirm === 'prod' ? 'Yes, proceed in production' : 'Apply'}
        busy={busy}
        onConfirm={() => runners[mode]()}
        onCancel={() => { setConfirm(null); setProd(false); }}
      >
        {confirm === 'prod' ? (
          <>⚠️ <strong>{orgLabel}</strong> is a <strong>PRODUCTION</strong> org. Proceed?</>
        ) : (
          <>Apply this change in <strong>{orgLabel}</strong>?</>
        )}
      </ConfirmDialog>
    </>
  );
}
