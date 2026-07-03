import React, { useEffect, useMemo, useRef, useState } from 'react';

/** A type-to-search combobox: input + filtered dropdown of options. */
export default function SearchableSelect({ options, value, onChange, placeholder, disabled }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const ref = useRef(null);

  useEffect(() => {
    const onDocMouseDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? options.filter((o) => o.toLowerCase().includes(q)) : options;
    return list.slice(0, 500); // cap the rendered list for very large types
  }, [options, query]);

  function pick(option) {
    onChange(option);
    setOpen(false);
    setQuery('');
  }

  function onKeyDown(e) {
    if (!open && (e.key === 'ArrowDown' || e.key === 'Enter')) {
      setOpen(true);
      return;
    }
    if (e.key === 'ArrowDown') setHighlight((h) => Math.min(h + 1, filtered.length - 1));
    else if (e.key === 'ArrowUp') setHighlight((h) => Math.max(h - 1, 0));
    else if (e.key === 'Enter' && filtered[highlight]) pick(filtered[highlight]);
    else if (e.key === 'Escape') setOpen(false);
  }

  return (
    <div className="combo" ref={ref}>
      <input
        value={open ? query : value}
        placeholder={value || placeholder}
        disabled={disabled}
        onFocus={() => {
          setOpen(true);
          setQuery('');
          setHighlight(0);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setHighlight(0);
        }}
        onKeyDown={onKeyDown}
      />
      {open && !disabled && (
        <ul className="combo-list nowheel">
          {filtered.length === 0 && <li className="combo-empty">No matches</li>}
          {filtered.map((o, i) => (
            <li
              key={o}
              className={`${o === value ? 'sel' : ''} ${i === highlight ? 'hl' : ''}`}
              onMouseEnter={() => setHighlight(i)}
              onMouseDown={() => pick(o)}
            >
              {o}
            </li>
          ))}
          {options.length > filtered.length && query.trim() === '' && (
            <li className="combo-empty">Type to search {options.length} items…</li>
          )}
        </ul>
      )}
    </div>
  );
}
