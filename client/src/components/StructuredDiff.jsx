import React, { useMemo, useState } from 'react';

// Keys that uniquely identify an item inside a metadata array, so e.g. a field
// or a fieldPermission is matched by name across orgs instead of by position.
const ID_KEYS = [
  'fullName',
  'name',
  'field',
  'apexClass',
  'object',
  'tab',
  'application',
  'recordType',
  'layout',
  'flow',
  'label',
];

function keyForItem(item) {
  if (item && typeof item === 'object') {
    for (const k of ID_KEYS) {
      if (typeof item[k] === 'string') return item[k];
    }
  }
  return null;
}

/** Flatten nested metadata to a map of dot/bracket path -> primitive value. */
function flatten(value, prefix, out) {
  if (Array.isArray(value)) {
    const keyable = value.length > 0 && value.every((v) => keyForItem(v) !== null);
    if (keyable) {
      for (const item of value) flatten(item, `${prefix}[${keyForItem(item)}]`, out);
    } else {
      value.forEach((item, i) => flatten(item, `${prefix}[${i}]`, out));
    }
  } else if (value && typeof value === 'object') {
    for (const k of Object.keys(value)) {
      flatten(value[k], prefix ? `${prefix}.${k}` : k, out);
    }
  } else {
    out[prefix] = value;
  }
  return out;
}

function parse(content) {
  if (!content) return {};
  try {
    return JSON.parse(content);
  } catch {
    return {};
  }
}

const show = (v) => (v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v));

export default function StructuredDiff({ base, target, baseLabel, targetLabel, onlyDiffs }) {
  const [filter, setFilter] = useState('');

  const rows = useMemo(() => {
    const baseFlat = flatten(parse(base), '', {});
    const targetFlat = flatten(parse(target), '', {});
    const paths = [...new Set([...Object.keys(baseFlat), ...Object.keys(targetFlat)])].sort((a, b) =>
      a.localeCompare(b)
    );
    return paths.map((path) => {
      const inBase = path in baseFlat;
      const inTarget = path in targetFlat;
      let status = 'same';
      if (inBase && !inTarget) status = 'removed';
      else if (!inBase && inTarget) status = 'added';
      else if (baseFlat[path] !== targetFlat[path]) status = 'changed';
      return { path, base: baseFlat[path], target: targetFlat[path], status };
    });
  }, [base, target]);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return rows.filter((r) => {
      if (onlyDiffs && r.status === 'same') return false;
      if (q && !r.path.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, filter, onlyDiffs]);

  const changes = rows.filter((r) => r.status !== 'same').length;

  return (
    <div className="struct">
      <div className="struct-head">
        <input
          placeholder="Filter fields…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <span className="muted">
          {changes} difference{changes === 1 ? '' : 's'} across {rows.length} fields
        </span>
      </div>
      <div className="struct-wrap">
        <table className="struct-table">
          <thead>
            <tr>
              <th>Field / path</th>
              <th>{baseLabel} (base)</th>
              <th>{targetLabel}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.path} className={`st-${r.status}`}>
                <td className="path">{r.path}</td>
                <td>{show(r.base)}</td>
                <td>{show(r.target)}</td>
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={3} className="muted">
                  No matching fields.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
