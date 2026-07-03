import React, { useEffect, useMemo, useState } from 'react';
import SearchableSelect from './SearchableSelect.jsx';
import { api, download, toCsv } from '../api';
import { jsonToXml } from '../xml';

function buildJson(items) {
  const map = {};
  for (const it of items) {
    if (!it.present) continue;
    let value = it.content;
    if (it.format === 'json') {
      try {
        value = JSON.parse(it.content);
      } catch {
        /* keep string */
      }
    }
    map[it.fullName] = value;
  }
  return JSON.stringify(map, null, 2);
}

function buildXml(items, type) {
  return items
    .filter((it) => it.present)
    .map((it) =>
      it.format === 'json'
        ? `<!-- ${it.fullName} -->\n${jsonToXml(it.content, type)}`
        : `<!-- ${it.fullName} (${it.format}) -->\n${it.content}`
    )
    .join('\n\n');
}

export default function ExportTab({ orgs, baseOrg }) {
  const [orgId, setOrgId] = useState('');
  const [types, setTypes] = useState([]);
  const [type, setType] = useState('');
  const [components, setComponents] = useState([]);
  const [selected, setSelected] = useState(() => new Set());
  const [filter, setFilter] = useState('');
  const [loading, setLoading] = useState('');
  const [error, setError] = useState(null);

  // Field-permissions export
  const [fpObjects, setFpObjects] = useState([]);
  const [fpObject, setFpObject] = useState('');
  const [fpBusy, setFpBusy] = useState(false);

  useEffect(() => {
    if (!orgId && orgs.length) setOrgId((orgs.find((o) => o.isBase) || orgs[0]).id);
  }, [orgs]);

  useEffect(() => {
    if (!orgId) return;
    setTypes([]);
    setType('');
    reset();
    setFpObjects([]);
    setFpObject('');
    setLoading('types');
    api
      .metadataTypes(orgId)
      .then((d) => setTypes(d.types))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(''));
    api
      .inventoryObjects(orgId)
      .then((d) => setFpObjects(d.objects.map((o) => o.name)))
      .catch(() => {});
  }, [orgId]);

  useEffect(() => {
    if (!orgId || !type) return;
    reset();
    setLoading('components');
    api
      .components(type, orgId)
      .then((d) => setComponents(d.components))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(''));
  }, [type, orgId]);

  function reset() {
    setComponents([]);
    setSelected(new Set());
    setError(null);
  }

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? components.filter((c) => c.toLowerCase().includes(q)) : components;
  }, [components, filter]);

  function toggle(name) {
    setSelected((s) => {
      const next = new Set(s);
      next.has(name) ? next.delete(name) : next.add(name);
      return next;
    });
  }

  async function doExport(format) {
    setLoading('export');
    setError(null);
    try {
      const { items } = await api.exportComponents({ orgId, type, fullNames: [...selected] });
      if (format === 'json') download(`${type}-export.json`, buildJson(items), 'application/json');
      else download(`${type}-export.xml`, buildXml(items, type), 'application/xml');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading('');
    }
  }

  async function exportFieldPerms() {
    if (!fpObject) return;
    setFpBusy(true);
    setError(null);
    try {
      const { rows } = await api.fieldPermissions(orgId, fpObject);
      const csv = toCsv(
        ['Field', 'Profile / Permission Set', 'Type', 'Read', 'Edit'],
        rows.map((r) => [r.field, r.parent, r.parentType, r.read, r.edit])
      );
      download(`${fpObject}-field-permissions.csv`, csv, 'text/csv');
    } catch (e) {
      setError(e.message);
    } finally {
      setFpBusy(false);
    }
  }

  // Pivot field permissions into a field × parent availability matrix.
  async function exportAvailability() {
    if (!fpObject) return;
    setFpBusy(true);
    setError(null);
    try {
      const { rows } = await api.fieldPermissions(orgId, fpObject);
      const parents = [...new Set(rows.map((r) => r.parent))].sort();
      const byField = {};
      rows.forEach((r) => {
        (byField[r.field] = byField[r.field] || {})[r.parent] = r.edit ? 'RW' : r.read ? 'R' : '-';
      });
      const csvRows = Object.keys(byField)
        .sort()
        .map((f) => [f, ...parents.map((p) => byField[f][p] || '-')]);
      download(`${fpObject}-field-availability.csv`, toCsv(['Field', ...parents], csvRows), 'text/csv');
    } catch (e) {
      setError(e.message);
    } finally {
      setFpBusy(false);
    }
  }

  async function exportUsage() {
    if (!fpObject) return;
    setFpBusy(true);
    setError(null);
    try {
      const { total, fields } = await api.fieldUsage(orgId, fpObject);
      const csv = toCsv(
        [`Field (of ${total} records)`, 'Label', 'Type', 'Populated', 'Populated %'],
        fields.map((f) => [f.field, f.label, f.type, f.populated ?? '', f.percent ?? ''])
      );
      download(`${fpObject}-field-usage.csv`, csv, 'text/csv');
    } catch (e) {
      setError(e.message);
    } finally {
      setFpBusy(false);
    }
  }

  async function exportDependencies() {
    if (!fpObject) return;
    setFpBusy(true);
    setError(null);
    try {
      const { rows } = await api.picklistDependencies(orgId, fpObject);
      download(
        `${fpObject}-dependent-picklists.csv`,
        toCsv(['Field', 'Label', 'Controlled by', 'Values'], rows.map((r) => [r.field, r.label, r.controlledBy, r.values.join(' | ')])),
        'text/csv'
      );
    } catch (e) {
      setError(e.message);
    } finally {
      setFpBusy(false);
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
        <h2>Export metadata</h2>
        <p className="muted">Export selected components of any type to a JSON or XML file.</p>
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
            Type
            <SearchableSelect
              options={types}
              value={type}
              onChange={setType}
              placeholder={loading === 'types' ? 'Loading types…' : 'Search a metadata type…'}
              disabled={loading === 'types'}
            />
          </label>
        </div>
        {error && <p className="error">{error}</p>}
      </section>

      {type && (
        <section className="panel">
          <div className="panel-head">
            <h2>
              {type} <span className="muted">({selected.size} of {components.length} selected)</span>
            </h2>
            <span>
              <button className="link" onClick={() => setSelected(new Set(visible))} disabled={!visible.length}>
                select all
              </button>
              <button className="link" onClick={() => setSelected(new Set())} disabled={!selected.size}>
                clear
              </button>
            </span>
          </div>
          <div className="struct-head">
            <input placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            {loading === 'components' && <span className="muted">Loading…</span>}
          </div>
          <div className="pick-list">
            {visible.map((c) => (
              <label key={c} className="pick-item">
                <input type="checkbox" checked={selected.has(c)} onChange={() => toggle(c)} />
                {c}
              </label>
            ))}
            {!loading && visible.length === 0 && <p className="muted">No components.</p>}
          </div>
          <div className="diff-toolbar">
            <button onClick={() => doExport('json')} disabled={!selected.size || loading === 'export'}>
              ↓ Export JSON
            </button>
            <button onClick={() => doExport('xml')} disabled={!selected.size || loading === 'export'}>
              ↓ Export XML
            </button>
            {loading === 'export' && <span className="muted">Fetching…</span>}
          </div>
        </section>
      )}

      <section className="panel">
        <h2>Field permissions export</h2>
        <p className="muted">
          Export field-level security (Read/Edit) across all profiles & permission sets for an object.
        </p>
        <div className="pickers" style={{ marginTop: 12 }}>
          <label>
            Object
            <SearchableSelect
              options={fpObjects}
              value={fpObject}
              onChange={setFpObject}
              placeholder="Search an object…"
            />
          </label>
          <button onClick={exportFieldPerms} disabled={!fpObject || fpBusy}>
            {fpBusy ? 'Exporting…' : '↓ Field permissions'}
          </button>
          <button className="link" onClick={exportAvailability} disabled={!fpObject || fpBusy}>
            ↓ Availability matrix
          </button>
          <button className="link" onClick={exportDependencies} disabled={!fpObject || fpBusy}>
            ↓ Dependent picklists
          </button>
          <button className="link" onClick={exportUsage} disabled={!fpObject || fpBusy}>
            ↓ Field usage
          </button>
        </div>
      </section>
    </>
  );
}
