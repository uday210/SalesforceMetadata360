import React, { useEffect, useMemo, useState } from 'react';
import SearchableSelect from './SearchableSelect.jsx';
import { api, download, toCsv } from '../api';

const FIELD_COLS = [
  ['name', 'API Name'],
  ['label', 'Label'],
  ['type', 'Type'],
  ['length', 'Length'],
  ['required', 'Required'],
  ['unique', 'Unique'],
  ['externalId', 'External ID'],
  ['referenceTo', 'References'],
  ['picklistValues', 'Picklist values'],
  ['formula', 'Formula'],
  ['helpText', 'Help text'],
];

export default function Inventory({ orgs, baseOrg }) {
  const [orgId, setOrgId] = useState('');
  const [objects, setObjects] = useState([]);
  const [object, setObject] = useState('');
  const [fields, setFields] = useState([]);
  const [filter, setFilter] = useState('');
  const [loading, setLoading] = useState('');
  const [error, setError] = useState(null);
  const [usage, setUsage] = useState(null); // { field, loading, data, error }

  useEffect(() => {
    if (!orgId && orgs.length) setOrgId((orgs.find((o) => o.isBase) || orgs[0]).id);
  }, [orgs]);

  useEffect(() => {
    if (!orgId) return;
    setObjects([]);
    setObject('');
    setFields([]);
    setLoading('objects');
    setError(null);
    api
      .inventoryObjects(orgId)
      .then((d) => setObjects(d.objects))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(''));
  }, [orgId]);

  useEffect(() => {
    if (!orgId || !object) return;
    setFields([]);
    setLoading('fields');
    setError(null);
    api
      .inventoryFields(orgId, object)
      .then((d) => setFields(d.fields))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(''));
  }, [object]);

  const objectNames = useMemo(() => objects.map((o) => o.name), [objects]);
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q
      ? fields.filter((f) => f.name.toLowerCase().includes(q) || f.label.toLowerCase().includes(q))
      : fields;
  }, [fields, filter]);

  function exportFields() {
    const rows = visible.map((f) => FIELD_COLS.map(([k]) => f[k]));
    download(`${object}-fields.csv`, toCsv(FIELD_COLS.map(([, h]) => h), rows), 'text/csv');
  }

  function exportObjects() {
    const rows = objects.map((o) => [o.name, o.label, o.custom ? 'Custom' : 'Standard', o.keyPrefix || '']);
    download('objects.csv', toCsv(['API Name', 'Label', 'Kind', 'Key prefix'], rows), 'text/csv');
  }

  async function showWhereUsed(fieldName) {
    setUsage({ field: fieldName, loading: true, data: null, error: null });
    try {
      const data = await api.whereUsed(orgId, object, fieldName);
      setUsage({ field: fieldName, loading: false, data, error: null });
    } catch (e) {
      setUsage({ field: fieldName, loading: false, data: null, error: e.message });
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
        <h2>Metadata inventory</h2>
        <p className="muted">Browse an org's objects and their field-level data dictionary, and export to CSV/Excel.</p>
        <div className="pickers" style={{ marginTop: 12 }}>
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
          <label>
            Object {objects.length > 0 && <span className="muted">({objects.length})</span>}
            <SearchableSelect
              options={objectNames}
              value={object}
              onChange={setObject}
              placeholder={loading === 'objects' ? 'Loading objects…' : 'Search an object…'}
              disabled={loading === 'objects'}
            />
          </label>
          <button className="link" onClick={exportObjects} disabled={!objects.length}>
            ↓ Export object list
          </button>
        </div>
        {error && <p className="error">{error}</p>}
      </section>

      {object && (
        <section className="panel">
          <div className="panel-head">
            <h2>
              {object} · <span className="muted">{fields.length} fields</span>
            </h2>
            <button className="link" onClick={exportFields} disabled={!fields.length}>
              ↓ Export fields (CSV/Excel)
            </button>
          </div>
          <div className="struct-head">
            <input placeholder="Filter fields…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            {loading === 'fields' && <span className="muted">Loading…</span>}
          </div>
          <div className="struct-wrap">
            <table className="struct-table inv-table">
              <thead>
                <tr>
                  {FIELD_COLS.map(([, h]) => (
                    <th key={h}>{h}</th>
                  ))}
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {visible.map((f) => (
                  <tr key={f.name} className={f.custom ? 'st-added' : ''}>
                    {FIELD_COLS.map(([k]) => (
                      <td key={k} className={k === 'name' ? 'path' : ''}>
                        {typeof f[k] === 'boolean' ? (f[k] ? '✓' : '') : f[k]}
                      </td>
                    ))}
                    <td>
                      <button className="link" onClick={() => showWhereUsed(f.name)}>
                        where used
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {usage && (
        <section className="panel">
          <div className="panel-head">
            <h2>
              Where used · <code>{object}.{usage.field}</code>
            </h2>
            <button className="link" onClick={() => setUsage(null)}>
              close
            </button>
          </div>
          {usage.loading && <p className="muted">Scanning dependencies, permissions and Apex…</p>}
          {usage.error && <p className="error">{usage.error}</p>}
          {usage.data && <WhereUsed data={usage.data} />}
        </section>
      )}
    </>
  );
}

function UsageGroup({ title, items, render }) {
  return (
    <div className="usage-group">
      <h3>
        {title} <span className="muted">({items.length})</span>
      </h3>
      {items.length === 0 ? (
        <p className="muted">None found.</p>
      ) : (
        <ul className="usage-list">
          {items.map((it, i) => (
            <li key={i}>{render(it)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function WhereUsed({ data }) {
  return (
    <>
      <p className="muted">
        Approximate — combines the Dependency API, field-level security, and an Apex text search.
      </p>
      <UsageGroup
        title="Metadata dependencies"
        items={data.dependencies}
        render={(d) => (
          <>
            <span className="tag">{d.type}</span> {d.name}
          </>
        )}
      />
      <UsageGroup
        title="Profiles / Permission Sets with access"
        items={data.fieldPermissions}
        render={(p) => (
          <>
            <span className="tag">{p.type}</span> {p.name} —{' '}
            {[p.read && 'Read', p.edit && 'Edit'].filter(Boolean).join(' + ') || 'no access'}
          </>
        )}
      />
      <UsageGroup
        title="Apex classes referencing the name"
        items={data.apex}
        render={(a) => a.name}
      />
      {data.errors.length > 0 && (
        <p className="muted">Some sources were unavailable: {data.errors.join('; ')}</p>
      )}
    </>
  );
}
