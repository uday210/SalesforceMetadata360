import React, { useMemo, useState } from 'react';

// Each section of a Profile / Permission Set, how to identify a row, and which
// boolean flags to surface (or a single string value for visibility settings).
const SECTIONS = [
  {
    key: 'objectPermissions',
    label: 'Object access',
    idKey: 'object',
    flags: [
      ['allowRead', 'R'],
      ['allowCreate', 'C'],
      ['allowEdit', 'U'],
      ['allowDelete', 'D'],
      ['viewAllRecords', 'ViewAll'],
      ['modifyAllRecords', 'ModAll'],
    ],
  },
  {
    key: 'fieldPermissions',
    label: 'Field access',
    idKey: 'field',
    flags: [
      ['readable', 'Read'],
      ['editable', 'Edit'],
    ],
  },
  { key: 'userPermissions', label: 'System permissions', idKey: 'name', flags: [['enabled', '✓']] },
  { key: 'classAccesses', label: 'Apex class access', idKey: 'apexClass', flags: [['enabled', '✓']] },
  { key: 'pageAccesses', label: 'VF page access', idKey: 'apexPage', flags: [['enabled', '✓']] },
  {
    key: 'recordTypeVisibilities',
    label: 'Record type visibility',
    idKey: 'recordType',
    flags: [
      ['visible', 'visible'],
      ['default', 'default'],
    ],
  },
  { key: 'tabVisibilities', label: 'Tab visibility', idKey: 'tab', valueKey: 'visibility' },
  {
    key: 'applicationVisibilities',
    label: 'App visibility',
    idKey: 'application',
    flags: [
      ['visible', 'visible'],
      ['default', 'default'],
    ],
  },
];

const truthy = (v) => v === true || v === 'true';

function safeParse(content) {
  try {
    return JSON.parse(content);
  } catch {
    return null;
  }
}

function asArray(v) {
  if (!v) return [];
  return Array.isArray(v) ? v : [v];
}

/** Build a compact signature for one permission row in one org. */
function signature(item, section) {
  if (!item) return null;
  if (section.valueKey) return String(item[section.valueKey] ?? '');
  const on = section.flags.filter(([f]) => truthy(item[f])).map(([, lbl]) => lbl);
  return on.length ? on.join(' ') : '(none)';
}

export default function PermissionMatrix({ result }) {
  const [onlyDiffs, setOnlyDiffs] = useState(true);
  const [filter, setFilter] = useState('');

  const orgs = useMemo(
    () => result.results.map((o) => ({ ...o, data: o.present ? safeParse(o.content) : null })),
    [result]
  );

  const sections = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return SECTIONS.map((section) => {
      // Index each org's items for this section by their identifier.
      const perOrg = orgs.map((o) => {
        const map = new Map();
        for (const item of asArray(o.data?.[section.key])) {
          if (item && item[section.idKey] != null) map.set(String(item[section.idKey]), item);
        }
        return map;
      });
      const ids = [...new Set(perOrg.flatMap((m) => [...m.keys()]))].sort((a, b) => a.localeCompare(b));
      if (ids.length === 0) return null;

      const present = orgs.map((o, i) => ({ org: o, map: perOrg[i] }));
      const rows = ids
        .filter((id) => !q || id.toLowerCase().includes(q))
        .map((id) => {
          const cells = present.map(({ org, map }) => ({
            label: org.label,
            isBase: org.isBase,
            hasComponent: !!org.data,
            sig: org.data ? signature(map.get(id), section) : null,
          }));
          const sigs = cells.filter((c) => c.hasComponent).map((c) => c.sig ?? '∅');
          const differs = new Set(sigs).size > 1;
          return { id, cells, differs };
        });

      const visible = onlyDiffs ? rows.filter((r) => r.differs) : rows;
      const diffCount = rows.filter((r) => r.differs).length;
      return { section, rows: visible, diffCount, totalRows: rows.length };
    }).filter((s) => s && s.rows.length > 0);
  }, [orgs, onlyDiffs, filter]);

  return (
    <div className="perm">
      <div className="struct-head">
        <input placeholder="Filter rows…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <label className="check">
          <input type="checkbox" checked={onlyDiffs} onChange={(e) => setOnlyDiffs(e.target.checked)} />
          Only differences
        </label>
        <span className="muted">comparing {orgs.length} orgs</span>
      </div>

      {sections.length === 0 && (
        <p className="muted">
          {onlyDiffs ? 'No differences found across orgs.' : 'No permission data found.'}
        </p>
      )}

      {sections.map(({ section, rows, diffCount, totalRows }) => (
        <div className="perm-section" key={section.key}>
          <h3>
            {section.label}{' '}
            <span className="muted">
              ({diffCount} differ of {totalRows})
            </span>
          </h3>
          <div className="struct-wrap">
            <table className="struct-table perm-table">
              <thead>
                <tr>
                  <th>{section.idKey}</th>
                  {result.results.map((o) => (
                    <th key={o.orgId}>
                      {o.label}
                      {o.isBase ? ' (base)' : ''}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={r.differs ? 'st-changed' : ''}>
                    <td className="path">{r.id}</td>
                    {r.cells.map((c, i) => (
                      <td key={i} className={c.sig == null ? 'muted' : ''}>
                        {!c.hasComponent ? '— (no component)' : c.sig == null ? '—' : c.sig}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}
