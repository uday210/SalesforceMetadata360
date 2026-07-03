import React, { useState } from 'react';
import BulkFields from './BulkFields.jsx';
import AdminTools from './AdminTools.jsx';

const MODES = [
  ['fields', 'Create fields', 'Add many custom fields to an object at once'],
  ['object', 'Create object', 'Create a new custom object'],
  ['access', 'Field access', 'Set Read/Edit field-level security across profiles & permission sets'],
];

export default function Create({ orgs, baseOrg }) {
  const [mode, setMode] = useState('fields');
  const active = MODES.find((m) => m[0] === mode);

  return (
    <>
      <section className="panel">
        <h2>Create &amp; update metadata</h2>
        <div className="seg" style={{ marginTop: 8 }}>
          {MODES.map(([key, label]) => (
            <button key={key} className={mode === key ? 'active' : ''} onClick={() => setMode(key)}>
              {label}
            </button>
          ))}
        </div>
        <p className="muted" style={{ marginTop: 10 }}>
          {active[2]}. Writes to production require explicit confirmation.
        </p>
      </section>

      {mode === 'fields' && <BulkFields orgs={orgs} baseOrg={baseOrg} />}
      {mode !== 'fields' && <AdminTools orgs={orgs} baseOrg={baseOrg} only={mode} />}
    </>
  );
}
