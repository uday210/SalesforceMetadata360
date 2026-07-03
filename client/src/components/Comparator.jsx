import React, { useEffect, useMemo, useRef, useState } from 'react';
import ReactDiffViewer, { DiffMethod } from 'react-diff-viewer-continued';
import StructuredDiff from './StructuredDiff.jsx';
import PermissionMatrix from './PermissionMatrix.jsx';
import SearchableSelect from './SearchableSelect.jsx';
import ConfirmDialog from './ConfirmDialog.jsx';
import { buildCompareReport, buildMatrixReport } from '../report';
import { jsonToXml } from '../xml';
import { api } from '../api';

const PERMISSION_TYPES = ['Profile', 'PermissionSet', 'PermissionSetGroup', 'MutingPermissionSet'];

function downloadFile(filename, text) {
  const blob = new Blob([text], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function Comparator({ baseOrg, dark, requestedType, ai }) {
  const [aiOut, setAiOut] = useState(null); // { kind, text }
  const [aiBusy, setAiBusy] = useState('');
  const [aiErr, setAiErr] = useState(null);
  const [splitView, setSplitView] = useState(true);
  const [onlyDiffs, setOnlyDiffs] = useState(false);
  const [diffView, setDiffView] = useState('text'); // 'text' | 'structured' | 'permissions'
  const [types, setTypes] = useState([]);
  const [type, setType] = useState('');
  const [components, setComponents] = useState([]);
  const [filter, setFilter] = useState('');
  const [mode, setMode] = useState('single'); // 'single' | 'bulk'

  const [component, setComponent] = useState('');
  const [result, setResult] = useState(null);
  const [bulkResult, setBulkResult] = useState(null);
  const [targetId, setTargetId] = useState('');

  const [loading, setLoading] = useState('');
  const [error, setError] = useState(null);
  const resultRef = useRef(null);
  const pendingBulk = useRef(false);

  // When a diff loads from drilling into the matrix, scroll it into view so the
  // differences aren't hidden below a tall table.
  useEffect(() => {
    if (result && bulkResult && resultRef.current) {
      resultRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [result]);

  // Load metadata types from the base org whenever the base changes.
  useEffect(() => {
    if (!baseOrg) return;
    setTypes([]);
    setType('');
    resetSelections();
    setLoading('types');
    api
      .metadataTypes()
      .then((d) => setTypes(d.types))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(''));
  }, [baseOrg?.id]);

  // Load components when a type is chosen. If a drift-dashboard drill-in is
  // pending, auto-run the bulk comparison once components are loaded.
  useEffect(() => {
    if (!type) return;
    setComponents([]);
    resetSelections();
    setLoading('components');
    api
      .components(type)
      .then(async (d) => {
        setComponents(d.components);
        if (pendingBulk.current) {
          pendingBulk.current = false;
          await runBulkList(type, d.components);
        } else {
          setLoading('');
        }
      })
      .catch((e) => {
        setError(e.message);
        setLoading('');
      });
  }, [type]);

  // Open a type's matrix when requested from the drift dashboard.
  useEffect(() => {
    const reqType = requestedType?.type;
    if (!reqType) return;
    setFilter('');
    setMode('bulk');
    if (reqType === type && components.length) {
      runBulkList(reqType, components);
    } else {
      pendingBulk.current = true;
      setType(reqType);
    }
  }, [requestedType]);

  function resetSelections() {
    setComponent('');
    setResult(null);
    setBulkResult(null);
    setError(null);
  }

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? components.filter((c) => c.toLowerCase().includes(q)) : components;
  }, [components, filter]);

  async function runCompare(name) {
    const target = name || component;
    if (!type || !target) return;
    setComponent(target);
    setLoading('compare');
    setError(null);
    setResult(null);
    try {
      const data = await api.compare(type, target);
      setResult(data);
      const isJson = data.results.some((r) => r.format === 'json');
      setDiffView(
        PERMISSION_TYPES.includes(data.type) ? 'permissions' : isJson ? 'xml' : 'text'
      );
      const firstTarget = data.results.find((r) => !r.isBase);
      setTargetId(firstTarget ? firstTarget.orgId : '');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading('');
    }
  }

  async function runBulkList(bulkType, list) {
    if (!bulkType || list.length === 0) {
      setLoading('');
      return;
    }
    setLoading('bulk');
    setError(null);
    setBulkResult(null);
    setResult(null);
    try {
      const data = await api.compareBulk(bulkType, list);
      setBulkResult(data);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading('');
    }
  }

  function runBulk() {
    runBulkList(type, filtered);
  }

  // Cross-org deploy (push base → a target). status: confirm | confirm-prod | running | done | error
  const [deploy, setDeploy] = useState(null);

  async function runDeploy(confirmProduction) {
    const b = result.results.find((r) => r.isBase);
    setDeploy((d) => ({ ...d, status: 'running' }));
    try {
      const r = await api.deploy({
        sourceOrgId: b.orgId,
        targetOrgId: deploy.targetId,
        type: result.type,
        fullName: result.fullName,
        confirmProduction,
      });
      setDeploy((d) => ({ ...d, status: 'done', message: r.created ? 'Created' : 'Updated' }));
    } catch (e) {
      if (e.data?.needsProductionConfirm) setDeploy((d) => ({ ...d, status: 'confirm-prod' }));
      else setDeploy((d) => ({ ...d, status: 'error', message: e.message }));
    }
  }

  async function aiExplain() {
    setAiBusy('explain');
    setAiErr(null);
    setAiOut(null);
    try {
      const d = await api.aiExplainDiff({
        type: result.type,
        fullName: result.fullName,
        baseLabel: base.label,
        targetLabel: target.label,
        baseContent: base.content,
        targetContent: target.content,
      });
      setAiOut({ kind: 'Explanation', text: d.text });
    } catch (e) {
      setAiErr(e.message);
    } finally {
      setAiBusy('');
    }
  }
  async function aiRisk() {
    setAiBusy('risk');
    setAiErr(null);
    setAiOut(null);
    try {
      const d = await api.aiDeployRisk({
        type: result.type,
        fullName: result.fullName,
        sourceLabel: base.label,
        targetLabel: target.label,
        sourceContent: base.content,
        targetContent: target.content,
      });
      setAiOut({ kind: 'Deploy risk', text: d.text });
    } catch (e) {
      setAiErr(e.message);
    } finally {
      setAiBusy('');
    }
  }

  const base = result?.results.find((r) => r.isBase);
  const target = result?.results.find((r) => r.orgId === targetId);
  const deployTargetLabel = deploy && result?.results.find((r) => r.orgId === deploy.targetId)?.label;

  return (
    <>
      <section className="panel">
        <h2>2 · Pick metadata</h2>
        {!baseOrg ? (
          <p className="muted">Add and select a base org first.</p>
        ) : (
          <>
            <div className="pickers">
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

              <label>
                Mode
                <div className="mode-toggle">
                  <button
                    type="button"
                    className={mode === 'single' ? 'active' : ''}
                    onClick={() => setMode('single')}
                  >
                    Single component
                  </button>
                  <button
                    type="button"
                    className={mode === 'bulk' ? 'active' : ''}
                    onClick={() => setMode('bulk')}
                  >
                    Whole type (matrix)
                  </button>
                </div>
              </label>
            </div>

            {type && (
              <div className="pickers" style={{ marginTop: 12 }}>
                {mode === 'single' ? (
                  <>
                    <label>
                      Component
                      <SearchableSelect
                        options={components}
                        value={component}
                        onChange={setComponent}
                        placeholder={
                          loading === 'components'
                            ? 'Loading…'
                            : `Search components (${components.length})…`
                        }
                        disabled={loading === 'components'}
                      />
                    </label>
                    <button onClick={() => runCompare()} disabled={!component || loading === 'compare'}>
                      {loading === 'compare' ? 'Comparing…' : 'Compare across orgs'}
                    </button>
                  </>
                ) : (
                  <>
                    <label>
                      Filter components
                      <input
                        placeholder="Type to narrow the set…"
                        value={filter}
                        onChange={(e) => setFilter(e.target.value)}
                      />
                    </label>
                    <button onClick={runBulk} disabled={!filtered.length || loading === 'bulk'}>
                      {loading === 'bulk'
                        ? 'Comparing…'
                        : `Compare ${filtered.length} component${filtered.length === 1 ? '' : 's'}`}
                    </button>
                  </>
                )}
              </div>
            )}
            {mode === 'bulk' && filtered.length > 200 && (
              <p className="muted">Heads up: comparing {filtered.length} components may take a while.</p>
            )}
          </>
        )}
        {error && <p className="error">{error}</p>}
      </section>

      {bulkResult && (
        <BulkMatrix
          data={bulkResult}
          onDrill={runCompare}
          active={component}
          loading={loading === 'compare'}
        />
      )}

      {result && (
        <section className="panel" ref={resultRef}>
          <div className="panel-head">
            <h2>
              3 · {result.type} · <code>{result.fullName}</code>
            </h2>
            <button
              className="link"
              onClick={() =>
                downloadFile(
                  `${result.fullName}-report.html`,
                  buildCompareReport(result, new Date().toLocaleString())
                )
              }
            >
              ↓ Export report (HTML)
            </button>
          </div>

          <table className="summary">
            <thead>
              <tr>
                <th>Org</th>
                <th>Status vs base</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {result.results.map((r) => (
                <tr key={r.orgId} className={r.orgId === targetId ? 'sel' : ''}>
                  <td>
                    {r.label} {r.isBase && <span className="tag">BASE</span>}
                  </td>
                  <td>
                    <StatusCell r={r} />
                  </td>
                  <td className="row-actions">
                    {!r.isBase && !r.error && (
                      <button
                        className="link"
                        onClick={() => setTargetId(r.orgId)}
                        disabled={r.orgId === targetId}
                      >
                        view diff
                      </button>
                    )}
                    {!r.isBase && !r.error && base?.present && (
                      <button
                        className="link"
                        title={`Deploy this component from ${base.label} to ${r.label}`}
                        onClick={() => setDeploy({ targetId: r.orgId, status: 'confirm' })}
                      >
                        push base →
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <ConfirmDialog
            open={deploy && (deploy.status === 'confirm' || deploy.status === 'confirm-prod')}
            danger={deploy?.status === 'confirm-prod'}
            title={deploy?.status === 'confirm-prod' ? 'Deploy to PRODUCTION?' : 'Deploy component'}
            confirmLabel={deploy?.status === 'confirm-prod' ? 'Yes, deploy to production' : 'Deploy'}
            busy={deploy?.status === 'running'}
            onConfirm={() => runDeploy(deploy.status === 'confirm-prod')}
            onCancel={() => setDeploy(null)}
          >
            {deploy?.status === 'confirm-prod' ? (
              <>
                ⚠️ <strong>{deployTargetLabel}</strong> is a <strong>PRODUCTION</strong> org. Really deploy{' '}
                <code>{result.fullName}</code> to it?
              </>
            ) : (
              <>
                Deploy <code>{result.fullName}</code> from <strong>{base?.label}</strong> to{' '}
                <strong>{deployTargetLabel}</strong>? This overwrites the component in the target org.
              </>
            )}
          </ConfirmDialog>
          {deploy?.status === 'running' && <p className="muted">Deploying to {deployTargetLabel}…</p>}
          {deploy?.status === 'done' && (
            <p className="ok-banner">
              ✓ {deploy.message} <code>{result.fullName}</code> in {deployTargetLabel}. Re-run the comparison to
              refresh. <button className="link" onClick={() => setDeploy(null)}>Dismiss</button>
            </p>
          )}
          {deploy?.status === 'error' && (
            <p className="error">Deploy failed: {deploy.message} <button className="link" onClick={() => setDeploy(null)}>Dismiss</button></p>
          )}

          {target && target.error && (
            <p className="error">Error reading from {target.label}: {target.error}</p>
          )}
          {target && !target.error && !target.present && (
            <p className="missing-banner">
              No data present in <strong>{target.label}</strong> for this component.
            </p>
          )}
          {base && !base.present && (
            <p className="missing-banner">
              No data present in the base org (<strong>{base.label}</strong>) for this component.
            </p>
          )}

          {base && target && !target.error && (base.present || target.present) && (
            <>
              <div className="diff-toolbar">
                {base.format === 'json' || target.format === 'json' ? (
                  <div className="seg">
                    <button className={diffView === 'xml' ? 'active' : ''} onClick={() => setDiffView('xml')}>
                      XML
                    </button>
                    <button className={diffView === 'text' ? 'active' : ''} onClick={() => setDiffView('text')}>
                      JSON
                    </button>
                    <button
                      className={diffView === 'structured' ? 'active' : ''}
                      onClick={() => setDiffView('structured')}
                    >
                      Structured
                    </button>
                    {PERMISSION_TYPES.includes(result.type) && (
                      <button
                        className={diffView === 'permissions' ? 'active' : ''}
                        onClick={() => setDiffView('permissions')}
                      >
                        Permissions
                      </button>
                    )}
                  </div>
                ) : null}
                {(diffView === 'text' || diffView === 'xml') && (
                  <div className="seg">
                    <button className={splitView ? 'active' : ''} onClick={() => setSplitView(true)}>
                      Split
                    </button>
                    <button className={!splitView ? 'active' : ''} onClick={() => setSplitView(false)}>
                      Unified
                    </button>
                  </div>
                )}
                {diffView !== 'permissions' && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={onlyDiffs}
                      onChange={(e) => setOnlyDiffs(e.target.checked)}
                    />
                    Only differences
                  </label>
                )}
                {diffView === 'permissions' && (
                  <span className="muted">comparing all orgs vs base</span>
                )}
                <span className="spacer" />
                {base.present && (
                  <button
                    className="link"
                    onClick={() =>
                      downloadFile(`${result.fullName}.${base.format || 'txt'}`, base.content)
                    }
                  >
                    ↓ {base.label}
                  </button>
                )}
                {target.present && (
                  <button
                    className="link"
                    onClick={() =>
                      downloadFile(`${result.fullName}.${target.format || 'txt'}`, target.content)
                    }
                  >
                    ↓ {target.label}
                  </button>
                )}
              </div>
              {diffView === 'permissions' ? (
                <PermissionMatrix result={result} />
              ) : diffView === 'structured' ? (
                <StructuredDiff
                  base={base.content || ''}
                  target={target.content || ''}
                  baseLabel={base.label}
                  targetLabel={target.label}
                  onlyDiffs={onlyDiffs}
                />
              ) : (
                <div className="diff-wrap">
                  <ReactDiffViewer
                    oldValue={
                      diffView === 'xml' ? jsonToXml(base.content, result.type) : base.content || ''
                    }
                    newValue={
                      diffView === 'xml' ? jsonToXml(target.content, result.type) : target.content || ''
                    }
                    splitView={splitView}
                    showDiffOnly={onlyDiffs}
                    useDarkTheme={dark}
                    compareMethod={DiffMethod.LINES}
                    leftTitle={`${base.label} (base)`}
                    rightTitle={target.label}
                  />
                </div>
              )}
            </>
          )}

          {ai && base && target && !target.error && (
            <div className="ai-panel">
              <div className="ai-actions">
                <button className="link" onClick={aiExplain} disabled={!!aiBusy}>✨ Explain diff</button>
                {base.present && (
                  <button className="link" onClick={aiRisk} disabled={!!aiBusy}>
                    ✨ Deploy risk ({base.label} → {target.label})
                  </button>
                )}
                {aiBusy && <span className="muted">Asking Claude…</span>}
              </div>
              {aiErr && <p className="error">{aiErr}</p>}
              {aiOut && (
                <div className="ai-out">
                  <div className="ai-out-head">{aiOut.kind}</div>
                  <div className="ai-out-body">{aiOut.text}</div>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </>
  );
}

function StatusCell({ r }) {
  if (r.error) return <span className="chip err">error</span>;
  if (r.isBase) return <span className="muted">— (base)</span>;
  if (!r.present) return <span className="chip missing">not present</span>;
  if (r.stats?.identical) return <span className="chip ok">identical</span>;
  if (r.stats && r.stats.added != null) {
    return (
      <span>
        <span className="add">+{r.stats.added}</span> / <span className="del">−{r.stats.removed}</span> lines
      </span>
    );
  }
  return <span className="chip missing">differs</span>;
}

function rowStatus(component, baseIds) {
  const others = component.cells.filter((c) => !baseIds.has(c.orgId));
  if (others.some((c) => c.error)) return 'error';
  if (others.some((c) => !c.present)) return 'missing';
  if (others.some((c) => !c.identical)) return 'differs';
  return 'identical';
}

function BulkMatrix({ data, onDrill, active, loading }) {
  const [onlyDiffs, setOnlyDiffs] = useState(false);
  const orgs = data.orgs;
  const baseIds = useMemo(() => new Set(orgs.filter((o) => o.isBase).map((o) => o.orgId)), [orgs]);

  const rows = useMemo(
    () => data.components.map((c) => ({ ...c, status: rowStatus(c, baseIds) })),
    [data, baseIds]
  );

  const counts = useMemo(() => {
    const c = { identical: 0, differs: 0, missing: 0, error: 0 };
    rows.forEach((r) => (c[r.status] += 1));
    return c;
  }, [rows]);

  const visible = onlyDiffs ? rows.filter((r) => r.status !== 'identical') : rows;

  function exportCsv() {
    const cellText = (cell, isBase) =>
      cell.error ? 'error' : !cell.present ? 'missing' : isBase ? 'base' : cell.identical ? 'identical' : 'differs';
    const header = ['Component', ...orgs.map((o) => o.label + (o.isBase ? ' (base)' : ''))];
    const lines = rows.map((r) =>
      [r.fullName, ...r.cells.map((cell) => cellText(cell, baseIds.has(cell.orgId)))]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(',')
    );
    downloadFile(`${data.type}-comparison.csv`, [header.join(','), ...lines].join('\n'));
  }

  return (
    <section className="panel">
      <h2>
        Matrix · {data.type} · {data.components.length} components
      </h2>

      <div className="matrix-summary">
        <span className="chip ok">{counts.identical} identical</span>
        <span className="chip missing">{counts.differs} differ</span>
        <span className="chip missing">{counts.missing} missing somewhere</span>
        {counts.error > 0 && <span className="chip err">{counts.error} error</span>}
        <span className="spacer" />
        <label className="check">
          <input type="checkbox" checked={onlyDiffs} onChange={(e) => setOnlyDiffs(e.target.checked)} />
          Hide identical rows
        </label>
        <button className="link" onClick={exportCsv}>
          ↓ CSV
        </button>
        <button
          className="link"
          onClick={() =>
            downloadFile(`${data.type}-matrix-report.html`, buildMatrixReport(data, new Date().toLocaleString()))
          }
        >
          ↓ HTML report
        </button>
      </div>

      <div className="legend">
        <span className="cell ok">✓</span> identical
        <span className="cell diff">≠</span> differs
        <span className="cell miss">–</span> not present
        <span className="cell er">!</span> error
        <span className="drill-hint">👉 click any row to see its differences below</span>
        {loading && <span className="muted"> · loading diff…</span>}
      </div>

      <div className="matrix-wrap">
        <table className="matrix">
          <thead>
            <tr>
              <th className="name-col">Component</th>
              {orgs.map((o) => (
                <th key={o.orgId}>
                  {o.label}
                  {o.isBase ? ' (base)' : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((c) => (
              <tr
                key={c.fullName}
                className={c.fullName === active ? 'sel' : ''}
                onClick={() => onDrill(c.fullName)}
              >
                <td className="name-col">{c.fullName}</td>
                {c.cells.map((cell) => (
                  <td key={cell.orgId} className="matrix-cell">
                    <MatrixCell cell={cell} isBase={baseIds.has(cell.orgId)} />
                  </td>
                ))}
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td className="name-col" colSpan={orgs.length + 1}>
                  <span className="muted">No components match the current filter.</span>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function MatrixCell({ cell, isBase }) {
  if (cell.error) return <span className="cell er" title={cell.error}>!</span>;
  if (!cell.present) return <span className="cell miss">–</span>;
  if (isBase) return <span className="cell base" title="base">●</span>;
  if (cell.identical) return <span className="cell ok">✓</span>;
  return <span className="cell diff">≠</span>;
}
