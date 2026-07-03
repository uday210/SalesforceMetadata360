import React, { useEffect, useMemo, useState } from 'react';
import SearchableSelect from './SearchableSelect.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import { api } from '../api';

const TYPES = [
  'Text',
  'TextArea',
  'LongTextArea',
  'Number',
  'Currency',
  'Percent',
  'Checkbox',
  'Date',
  'DateTime',
  'Email',
  'Phone',
  'Url',
  'Picklist',
  'MultiselectPicklist',
];

const NEEDS_LENGTH = ['Text', 'LongTextArea'];
const NEEDS_PRECISION = ['Number', 'Currency', 'Percent'];
const NEEDS_VALUES = ['Picklist', 'MultiselectPicklist'];

const blankRow = () => ({ label: '', name: '', type: 'Text', length: '', precision: '', scale: '', picklistValues: '', required: false });

// Derive a valid-ish API name from a label.
function apiFromLabel(label) {
  const base = label
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_{2,}/g, '_');
  return base ? `${base}__c` : '';
}

export default function BulkFields({ orgs, baseOrg }) {
  const [orgId, setOrgId] = useState('');
  const [objects, setObjects] = useState([]);
  const [object, setObject] = useState('');
  const [rows, setRows] = useState([blankRow()]);
  const [loading, setLoading] = useState('');
  const [error, setError] = useState(null);
  const [results, setResults] = useState(null);
  const [confirm, setConfirm] = useState(null); // null | 'confirm' | 'confirm-prod'
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!orgId && orgs.length) setOrgId((orgs.find((o) => o.isBase) || orgs[0]).id);
  }, [orgs]);

  useEffect(() => {
    if (!orgId) return;
    setObjects([]);
    setObject('');
    setLoading('objects');
    api
      .inventoryObjects(orgId)
      .then((d) => setObjects(d.objects))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(''));
  }, [orgId]);

  const objectNames = useMemo(() => objects.map((o) => o.name), [objects]);

  function update(i, key, value) {
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [key]: value } : r)));
  }
  function updateLabel(i, label) {
    setRows((rs) =>
      rs.map((r, j) => (j === i ? { ...r, label, name: r.name || apiFromLabel(label) } : r))
    );
  }
  const addRow = () => setRows((rs) => [...rs, blankRow()]);
  const removeRow = (i) => setRows((rs) => (rs.length > 1 ? rs.filter((_, j) => j !== i) : rs));

  const validRows = rows.filter((r) => r.label.trim() && r.type);

  async function submit(confirmProduction) {
    setBusy(true);
    setError(null);
    setResults(null);
    try {
      const d = await api.bulkCreateFields({ orgId, object, fields: validRows, confirmProduction });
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

  const orgLabel = orgs.find((o) => o.id === orgId)?.label;

  return (
    <>
      <section className="panel">
        <h2>Bulk create fields</h2>
        <p className="muted">
          Create multiple custom fields on an object at once. Writes are blocked on production orgs unless
          you confirm. (Field-level security isn't set automatically — grant access via a permission set
          after.)
        </p>
        <div className="pickers" style={{ marginTop: 12 }}>
          <label>
            Target org
            <select value={orgId} onChange={(e) => setOrgId(e.target.value)}>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                  {o.isBase ? ' (base)' : ''}
                </option>
              ))}
            </select>
          </label>
          <label>
            Object {objects.length > 0 && <span className="muted">({objects.length})</span>}
            <SearchableSelect
              options={objectNames}
              value={object}
              onChange={setObject}
              placeholder={loading === 'objects' ? 'Loading…' : 'Search an object…'}
              disabled={loading === 'objects'}
            />
          </label>
        </div>
        {error && <p className="error">{error}</p>}
      </section>

      {object && (
        <section className="panel">
          <div className="panel-head">
            <h2>
              Fields for <code>{object}</code>
            </h2>
            <button className="link" onClick={addRow}>
              + Add row
            </button>
          </div>

          <div className="struct-wrap">
            <table className="struct-table bulk-grid">
              <thead>
                <tr>
                  <th>Label</th>
                  <th>API Name</th>
                  <th>Type</th>
                  <th>Length / Precision / Values</th>
                  <th>Required</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td>
                      <input value={r.label} onChange={(e) => updateLabel(i, e.target.value)} placeholder="Field label" />
                    </td>
                    <td>
                      <input value={r.name} onChange={(e) => update(i, 'name', e.target.value)} placeholder="Auto __c" />
                    </td>
                    <td>
                      <select value={r.type} onChange={(e) => update(i, 'type', e.target.value)}>
                        {TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      {NEEDS_LENGTH.includes(r.type) && (
                        <input
                          value={r.length}
                          onChange={(e) => update(i, 'length', e.target.value)}
                          placeholder="length"
                          style={{ width: 90 }}
                        />
                      )}
                      {NEEDS_PRECISION.includes(r.type) && (
                        <span className="inline-inputs">
                          <input value={r.precision} onChange={(e) => update(i, 'precision', e.target.value)} placeholder="prec" style={{ width: 60 }} />
                          <input value={r.scale} onChange={(e) => update(i, 'scale', e.target.value)} placeholder="scale" style={{ width: 60 }} />
                        </span>
                      )}
                      {NEEDS_VALUES.includes(r.type) && (
                        <input
                          value={r.picklistValues}
                          onChange={(e) => update(i, 'picklistValues', e.target.value)}
                          placeholder="value1 | value2 | value3"
                        />
                      )}
                    </td>
                    <td style={{ textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        checked={r.required}
                        onChange={(e) => update(i, 'required', e.target.checked)}
                        disabled={['Checkbox', 'LongTextArea'].includes(r.type)}
                      />
                    </td>
                    <td>
                      <button className="link danger" onClick={() => removeRow(i)}>
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="diff-toolbar">
            <button disabled={validRows.length === 0 || busy} onClick={() => setConfirm('confirm')}>
              Create {validRows.length} field{validRows.length === 1 ? '' : 's'} in {orgLabel}
            </button>
          </div>

          <ConfirmDialog
            open={!!confirm}
            danger={confirm === 'confirm-prod'}
            title={confirm === 'confirm-prod' ? 'Write to PRODUCTION?' : 'Create fields'}
            confirmLabel={confirm === 'confirm-prod' ? 'Yes, create in production' : 'Create'}
            busy={busy}
            onConfirm={() => submit(confirm === 'confirm-prod')}
            onCancel={() => setConfirm(null)}
          >
            {confirm === 'confirm-prod' ? (
              <>
                ⚠️ <strong>{orgLabel}</strong> is a <strong>PRODUCTION</strong> org. Really create {validRows.length}{' '}
                field(s) on <code>{object}</code>?
              </>
            ) : (
              <>
                Create {validRows.length} field(s) on <code>{object}</code> in <strong>{orgLabel}</strong>?
              </>
            )}
          </ConfirmDialog>

          {results && (
            <table className="summary">
              <tbody>
                {results.map((r) => (
                  <tr key={r.fullName}>
                    <td>
                      <span className={`chip ${r.success ? 'ok' : 'err'}`}>{r.success ? 'created' : 'failed'}</span>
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
