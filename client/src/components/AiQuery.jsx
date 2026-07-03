import React, { useEffect, useMemo, useState } from 'react';
import { api, download, toCsv } from '../api';

const SUGGESTIONS = [
  'How many open opportunities are there per stage?',
  'List the 10 most recently created accounts with their owner.',
  'Which users have not logged in this year?',
  'Count contacts by mailing country.',
];

// Flatten a record one level for tabular display; nested objects/arrays are JSON.
function cellValue(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export default function AiQuery({ orgs, baseOrg, ai }) {
  const [orgId, setOrgId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [soql, setSoql] = useState('');
  const [explanation, setExplanation] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!orgId && orgs.length) setOrgId((orgs.find((o) => o.isBase) || orgs[0]).id);
  }, [orgs]);

  const columns = useMemo(() => {
    const recs = result?.records || [];
    const keys = [];
    recs.forEach((r) => Object.keys(r).forEach((k) => { if (!keys.includes(k)) keys.push(k); }));
    return keys;
  }, [result]);

  async function generate(q) {
    const text = (q ?? prompt).trim();
    if (!text) return;
    setPrompt(text);
    setBusy('generate');
    setError(null);
    setResult(null);
    setSoql('');
    setExplanation('');
    try {
      const d = await api.aiSoql(orgId, text);
      setSoql(d.soql || '');
      setExplanation(d.explanation || '');
      if (d.error) setError(d.error);
      if (d.result) setResult(d.result);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  async function run() {
    if (!soql.trim()) return;
    setBusy('run');
    setError(null);
    setResult(null);
    try {
      setResult(await api.runQuery(orgId, soql));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  }

  function exportCsv() {
    const recs = result?.records || [];
    download('query-results.csv', toCsv(columns, recs.map((r) => columns.map((c) => cellValue(r[c])))), 'text/csv');
  }

  if (!ai) {
    return (
      <section className="panel">
        <h2>Ask your data ✨</h2>
        <p className="muted">
          AI is not configured. Set <code>ANTHROPIC_API_KEY</code> in <code>server/.env</code> and restart to enable this.
        </p>
      </section>
    );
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
        <h2>Ask your data ✨</h2>
        <p className="muted">
          Ask a question in plain English — Claude writes a <strong>read-only</strong> SOQL query and runs it against the
          selected org. You can edit the query and re-run it.
        </p>
        <div className="pickers" style={{ marginTop: 12 }}>
          <label>
            Org
            <select value={orgId} onChange={(e) => setOrgId(e.target.value)}>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>{o.label}{o.isBase ? ' (base)' : ''}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="ai-gen" style={{ marginTop: 10 }}>
          <input
            placeholder="e.g. How many accounts were created this month?"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && generate()}
          />
          <button onClick={() => generate()} disabled={busy === 'generate' || !prompt.trim()}>
            {busy === 'generate' ? 'Generating…' : 'Generate & run'}
          </button>
        </div>
        <div className="chat-suggestions" style={{ marginTop: 10 }}>
          {SUGGESTIONS.map((s) => (
            <button key={s} className="chip-btn" onClick={() => generate(s)} disabled={!!busy}>{s}</button>
          ))}
        </div>
        {explanation && <p className="muted" style={{ marginTop: 10 }}>{explanation}</p>}
        {error && <p className="error">{error}</p>}
      </section>

      {(soql || result) && (
        <section className="panel">
          <div className="panel-head">
            <h2>Query</h2>
            <button className="link" onClick={run} disabled={busy === 'run' || !soql.trim()}>
              {busy === 'run' ? 'Running…' : '▶ Run query'}
            </button>
          </div>
          <textarea
            className="soql-box"
            value={soql}
            onChange={(e) => setSoql(e.target.value)}
            rows={Math.min(8, Math.max(2, soql.split('\n').length))}
            spellCheck={false}
          />

          {result && (
            <>
              <div className="matrix-summary" style={{ marginTop: 12 }}>
                <span className="chip">{result.totalSize} matched</span>
                <span className="chip">{result.returned} shown{result.done ? '' : ' (more available)'}</span>
                <span className="spacer" />
                <button className="link" onClick={exportCsv} disabled={!result.records.length}>↓ Export CSV</button>
              </div>
              {result.records.length === 0 ? (
                <p className="muted">No rows.</p>
              ) : (
                <div className="table-scroll">
                  <table className="inv-table">
                    <thead>
                      <tr>{columns.map((c) => <th key={c}>{c}</th>)}</tr>
                    </thead>
                    <tbody>
                      {result.records.map((r, i) => (
                        <tr key={i}>{columns.map((c) => <td key={c}>{cellValue(r[c])}</td>)}</tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}
