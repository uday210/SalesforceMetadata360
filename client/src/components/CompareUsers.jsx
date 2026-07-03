import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, download } from '../api';

const objFlags = [
  ['R', 'Read'],
  ['C', 'Create'],
  ['U', 'Edit'],
  ['D', 'Delete'],
  ['VA', 'ViewAll'],
  ['MA', 'ModAll'],
];
const objSig = (v) => objFlags.filter(([k]) => v && v[k]).map(([, l]) => l).join(' ') || '—';
const fldSig = (v) => [v && v.R && 'Read', v && v.E && 'Edit'].filter(Boolean).join(' + ') || '—';
const boolSig = (v) => (v ? '✓' : '—');

// category key -> [label, cell renderer]
const CATS = [
  ['objects', 'Object access', objSig],
  ['fields', 'Field access', fldSig],
  ['system', 'System permissions', boolSig],
  ['apex', 'Apex class access', boolSig],
  ['pages', 'VF page access', boolSig],
];

export default function CompareUsers({ orgs, baseOrg }) {
  const [orgId, setOrgId] = useState('');
  const [q, setQ] = useState('');
  const [users, setUsers] = useState([]);
  const [known, setKnown] = useState({}); // id -> user, accumulated so selections survive re-search
  const [selected, setSelected] = useState(() => new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [data, setData] = useState(null);

  const [cats, setCats] = useState(() => new Set(CATS.map((c) => c[0])));
  const [objFilter, setObjFilter] = useState('');
  const debounce = useRef(null);

  useEffect(() => {
    if (!orgId && orgs.length) setOrgId((orgs.find((o) => o.isBase) || orgs[0]).id);
  }, [orgs]);

  // Live search (debounced).
  useEffect(() => {
    if (!orgId) return;
    clearTimeout(debounce.current);
    debounce.current = setTimeout(() => {
      api
        .searchUsers(orgId, q)
        .then((d) => {
          setUsers(d.users);
          setKnown((prev) => {
            const next = { ...prev };
            d.users.forEach((u) => (next[u.id] = u));
            return next;
          });
        })
        .catch((e) => setError(e.message));
    }, 300);
    return () => clearTimeout(debounce.current);
  }, [q, orgId]);

  // Reset selection when switching orgs.
  useEffect(() => {
    setSelected(new Set());
    setKnown({});
    setData(null);
  }, [orgId]);

  // Instant client-side narrowing of the already-loaded list as you type.
  const visibleUsers = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return users;
    return users.filter((u) => u.name.toLowerCase().includes(s) || (u.username || '').toLowerCase().includes(s));
  }, [users, q]);

  function toggle(id) {
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }
  function toggleCat(key) {
    setCats((s) => {
      const n = new Set(s);
      n.has(key) ? n.delete(key) : n.add(key);
      return n;
    });
  }

  async function compare() {
    if (selected.size < 2) return;
    setLoading(true);
    setError(null);
    setData(null);
    try {
      setData(await api.compareUsers(orgId, [...selected]));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  const rowsFor = (key) => {
    let rows = (data && data[key]) || [];
    const f = objFilter.trim();
    if (f && key === 'objects') rows = rows.filter((r) => r.name === f);
    if (f && key === 'fields') rows = rows.filter((r) => r.name.split('.')[0] === f);
    return rows;
  };

  function exportCsv() {
    if (!data) return;
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const line = (cells) => cells.map(esc).join(',');
    const names = data.users.map((u) => u.name);
    const out = [];
    for (const [key, label, render] of CATS) {
      if (!cats.has(key)) continue;
      out.push(line([label, ...names]));
      rowsFor(key).forEach((r) => out.push(line([r.name, ...r.cells.map(render)])));
      out.push('');
    }
    download('user-comparison.csv', out.join('\n'), 'text/csv');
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
        <h2>Compare users</h2>
        <p className="muted">
          Compares each user's <strong>effective</strong> access (profile + permission sets) and shows only where
          they differ. Pick two or more users, then narrow the comparison below.
        </p>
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
            Search users
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="type a name or username…" />
          </label>
          <button onClick={compare} disabled={selected.size < 2 || loading}>
            {loading ? 'Comparing…' : `Compare ${selected.size} users`}
          </button>
        </div>

        {selected.size > 0 && (
          <div className="selected-types" style={{ marginTop: 8 }}>
            {[...selected].map((id) => (
              <span key={id} className="chip removable" onClick={() => toggle(id)}>
                {known[id]?.name || id} ✕
              </span>
            ))}
          </div>
        )}

        <div className="muted" style={{ marginTop: 8 }}>
          {visibleUsers.length} shown{users.length >= 200 ? ' (first 200 — refine search to find more)' : ''}
        </div>
        <div className="pick-list" style={{ maxHeight: 240 }}>
          {visibleUsers.map((u) => (
            <label key={u.id} className="pick-item">
              <input type="checkbox" checked={selected.has(u.id)} onChange={() => toggle(u.id)} />
              {u.name} <span className="muted">({u.username}) · {u.profile}</span>
            </label>
          ))}
          {visibleUsers.length === 0 && <p className="muted">No matching users.</p>}
        </div>

        <div className="scope-row">
          <span className="muted">Compare:</span>
          {CATS.map(([key, label]) => (
            <label key={key} className="check">
              <input type="checkbox" checked={cats.has(key)} onChange={() => toggleCat(key)} />
              {label}
            </label>
          ))}
          <span className="muted" style={{ marginLeft: 8 }}>
            Limit to object:
          </span>
          <input
            style={{ width: 180 }}
            value={objFilter}
            onChange={(e) => setObjFilter(e.target.value)}
            placeholder="(all) e.g. Account"
          />
        </div>
        {error && <p className="error">{error}</p>}
      </section>

      {data && (
        <section className="panel">
          <div className="panel-head">
            <h2>Access differences</h2>
            <button className="link" onClick={exportCsv}>↓ Export CSV</button>
          </div>
          <div className="user-cols">
            {data.users.map((u) => (
              <div key={u.id}>
                <strong>{u.name}</strong>
                <div className="muted">Profile: {u.profile}</div>
                <div className="muted">Perm sets: {u.permissionSets.join(', ') || '—'}</div>
                <div className="muted">Perm set groups: {(u.permissionSetGroups || []).join(', ') || '—'}</div>
                <div className="muted">Public groups: {(u.publicGroups || []).join(', ') || '—'}</div>
              </div>
            ))}
          </div>

          {CATS.filter(([key]) => cats.has(key)).map(([key, label, render]) => (
            <DiffSection key={key} title={label} users={data.users} rows={rowsFor(key)} render={render} />
          ))}
        </section>
      )}
    </>
  );
}

function DiffSection({ title, users, rows, render }) {
  return (
    <div className="perm-section">
      <h3>
        {title} <span className="muted">({rows.length} differ)</span>
      </h3>
      {rows.length === 0 ? (
        <p className="muted">No differences.</p>
      ) : (
        <div className="struct-wrap">
          <table className="struct-table perm-table">
            <thead>
              <tr>
                <th>Name</th>
                {users.map((u) => (
                  <th key={u.id}>{u.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name} className="st-changed">
                  <td className="path">{r.name}</td>
                  {r.cells.map((c, i) => {
                    const v = render(c);
                    return (
                      <td key={i} className={v === '✓' ? 'yes' : v === '—' ? 'no' : ''}>
                        {v === '✓' ? '✔ Yes' : v === '—' ? 'No' : v}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
