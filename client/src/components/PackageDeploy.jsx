import React, { useEffect, useMemo, useState } from 'react';
import SearchableSelect from './SearchableSelect.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import { api } from '../api';

const TEST_LEVELS = [
  ['NoTestRun', 'No tests'],
  ['RunSpecifiedTests', 'Specified tests'],
  ['RunLocalTests', 'Local tests'],
  ['RunAllTestsInOrg', 'All tests in org'],
];

export default function PackageDeploy({ orgs, baseOrg, ai }) {
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [types, setTypes] = useState([]);
  const [type, setType] = useState('');
  const [components, setComponents] = useState([]);
  const [selected, setSelected] = useState(() => new Set());
  const [filter, setFilter] = useState('');
  const [members, setMembers] = useState([]); // {type, fullName}
  const [checkOnly, setCheckOnly] = useState(true);
  const [testLevel, setTestLevel] = useState('NoTestRun');
  const [loading, setLoading] = useState('');
  const [error, setError] = useState(null);
  const [confirm, setConfirm] = useState(null); // 'confirm' | 'prod'
  const [prod, setProd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [plan, setPlan] = useState(null);
  const [planBusy, setPlanBusy] = useState(false);

  async function makePlan() {
    setPlanBusy(true);
    setPlan(null);
    setError(null);
    try {
      const d = await api.aiDeploymentPlan({ members, sourceOrgId: sourceId, targetOrgId: targetId, checkOnly, testLevel });
      setPlan(d.text);
    } catch (e) {
      setError(e.message);
    } finally {
      setPlanBusy(false);
    }
  }

  useEffect(() => {
    if (orgs.length === 0) return;
    const base = (orgs.find((o) => o.isBase) || orgs[0]).id;
    setSourceId((s) => s || base);
    setTargetId((t) => t || (orgs.find((o) => o.id !== base) || {}).id || '');
  }, [orgs]);

  useEffect(() => {
    if (!sourceId) return;
    setTypes([]);
    setType('');
    api.metadataTypes(sourceId).then((d) => setTypes(d.types)).catch((e) => setError(e.message));
  }, [sourceId]);

  useEffect(() => {
    if (!sourceId || !type) return;
    setComponents([]);
    setSelected(new Set());
    setLoading('components');
    api
      .components(type, sourceId)
      .then((d) => setComponents(d.components))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(''));
  }, [type, sourceId]);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? components.filter((c) => c.toLowerCase().includes(q)) : components;
  }, [components, filter]);

  function addSelected() {
    setMembers((ms) => {
      const key = (m) => `${m.type}:${m.fullName}`;
      const existing = new Set(ms.map(key));
      const additions = [...selected].map((fullName) => ({ type, fullName })).filter((m) => !existing.has(key(m)));
      return [...ms, ...additions];
    });
    setSelected(new Set());
  }
  const removeMember = (i) => setMembers((ms) => ms.filter((_, j) => j !== i));

  const orgLabel = (id) => orgs.find((o) => o.id === id)?.label || '';
  const canRun = sourceId && targetId && sourceId !== targetId && members.length > 0;

  async function run(confirmProduction) {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const r = await api.packageDeploy({ sourceOrgId: sourceId, targetOrgId: targetId, members, checkOnly, testLevel, confirmProduction });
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
        <h2>Package deploy</h2>
        <p className="muted">
          Retrieve selected components from the source org and deploy them to the target as one transaction
          (rolls back on any error). Use <strong>Validate only</strong> to check without saving.
        </p>
        <div className="pickers" style={{ marginTop: 12 }}>
          <label>
            From (source)
            <select value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>{o.label}{o.isBase ? ' (base)' : ''}</option>
              ))}
            </select>
          </label>
          <label>
            To (target)
            <select value={targetId} onChange={(e) => setTargetId(e.target.value)}>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>{o.label}{o.isBase ? ' (base)' : ''}</option>
              ))}
            </select>
          </label>
        </div>
        {sourceId === targetId && <p className="error">Source and target must be different orgs.</p>}
        {error && <p className="error">{error}</p>}
      </section>

      <section className="panel">
        <h2>Add components <span className="muted">({members.length} in package)</span></h2>
        <div className="pickers">
          <label>
            Type
            <SearchableSelect options={types} value={type} onChange={setType} placeholder="Search a metadata type…" />
          </label>
        </div>
        {type && (
          <>
            <div className="struct-head" style={{ marginTop: 8 }}>
              <input placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />
              <button className="link" onClick={() => setSelected(new Set(visible))} disabled={!visible.length}>select all</button>
              <button className="link" onClick={addSelected} disabled={!selected.size}>+ add {selected.size} to package</button>
              {loading === 'components' && <span className="muted">Loading…</span>}
            </div>
            <div className="pick-list">
              {visible.map((c) => (
                <label key={c} className="pick-item">
                  <input type="checkbox" checked={selected.has(c)} onChange={() => setSelected((s) => { const n = new Set(s); n.has(c) ? n.delete(c) : n.add(c); return n; })} />
                  {c}
                </label>
              ))}
            </div>
          </>
        )}

        {members.length > 0 && (
          <div className="selected-types" style={{ marginTop: 12 }}>
            {members.map((m, i) => (
              <span key={`${m.type}:${m.fullName}`} className="chip removable" onClick={() => removeMember(i)}>
                {m.type}: {m.fullName} ✕
              </span>
            ))}
          </div>
        )}
      </section>

      <section className="panel">
        <h2>Deploy</h2>
        <div className="pickers">
          <label className="check" style={{ alignSelf: 'center' }}>
            <input type="checkbox" checked={checkOnly} onChange={(e) => setCheckOnly(e.target.checked)} /> Validate only (no save)
          </label>
          <label>
            Test level
            <select value={testLevel} onChange={(e) => setTestLevel(e.target.value)}>
              {TEST_LEVELS.map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </select>
          </label>
          <button onClick={() => setConfirm('confirm')} disabled={!canRun || busy}>
            {busy ? 'Running…' : checkOnly ? `Validate ${members.length} → ${orgLabel(targetId)}` : `Deploy ${members.length} → ${orgLabel(targetId)}`}
          </button>
          {ai && (
            <button className="link" onClick={makePlan} disabled={!canRun || planBusy} style={{ alignSelf: 'center' }}>
              {planBusy ? '✨ Planning…' : '✨ Plan deployment'}
            </button>
          )}
        </div>
        {busy && <p className="muted">Retrieving from {orgLabel(sourceId)} and {checkOnly ? 'validating' : 'deploying'} to {orgLabel(targetId)} — this can take a minute…</p>}

        {plan && (
          <div className="ai-out" style={{ marginTop: 12 }}>
            <div className="ai-out-head">AI deployment plan</div>
            <div className="ai-out-body">{plan}</div>
          </div>
        )}

        {result && (
          <div className={`deploy-banner ${result.success ? '' : 'danger'}`} style={{ marginTop: 12, display: 'block' }}>
            <strong>{result.checkOnly ? 'Validation' : 'Deployment'} {result.success ? 'succeeded' : 'failed'}</strong> — {result.status}
            <div className="muted" style={{ marginTop: 4 }}>
              Components: {result.componentsDeployed}/{result.componentsTotal} · errors {result.componentErrors} · tests {result.testsCompleted} (failures {result.testErrors})
            </div>
            {result.componentFailures.length > 0 && (
              <table className="summary" style={{ marginTop: 8 }}>
                <tbody>
                  {result.componentFailures.map((f, i) => (
                    <tr key={i}>
                      <td><span className="chip err">{f.type}</span></td>
                      <td style={{ width: '100%' }}><code>{f.name}</code> — <span className="error">{f.problem}{f.line ? ` (line ${f.line})` : ''}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {result.testFailures.length > 0 && (
              <table className="summary">
                <tbody>
                  {result.testFailures.map((f, i) => (
                    <tr key={i}>
                      <td><span className="chip err">test</span></td>
                      <td style={{ width: '100%' }}><code>{f.name}</code> — <span className="error">{f.message}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={!!confirm}
        danger={confirm === 'prod' || !checkOnly}
        title={confirm === 'prod' ? 'Deploy to PRODUCTION?' : checkOnly ? 'Validate package' : 'Deploy package'}
        confirmLabel={confirm === 'prod' ? 'Yes, deploy to production' : checkOnly ? 'Validate' : 'Deploy'}
        busy={busy}
        onConfirm={() => run(confirm === 'prod')}
        onCancel={() => { setConfirm(null); setProd(false); }}
      >
        {confirm === 'prod' ? (
          <>⚠️ <strong>{orgLabel(targetId)}</strong> is a <strong>PRODUCTION</strong> org. Deploy {members.length} component(s)?</>
        ) : checkOnly ? (
          <>Validate {members.length} component(s) from <strong>{orgLabel(sourceId)}</strong> against <strong>{orgLabel(targetId)}</strong>? Nothing is saved.</>
        ) : (
          <>Deploy {members.length} component(s) from <strong>{orgLabel(sourceId)}</strong> to <strong>{orgLabel(targetId)}</strong> as one transaction?</>
        )}
      </ConfirmDialog>
    </>
  );
}
