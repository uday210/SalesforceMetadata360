import { diffLines } from 'diff';

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const REPORT_CSS = `
  body { font-family: -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; color: #16325c; margin: 24px; }
  h1 { font-size: 20px; } h2 { font-size: 16px; margin-top: 28px; }
  .meta { color: #5e6c84; font-size: 13px; }
  table { border-collapse: collapse; width: 100%; margin: 10px 0; font-size: 13px; }
  th, td { border: 1px solid #d8dde6; padding: 6px 10px; text-align: left; }
  th { background: #f4f6f9; }
  .ok { color: #2e844a; font-weight: 600; } .warn { color: #b95e04; font-weight: 600; }
  .err { color: #c23934; font-weight: 600; } .muted { color: #5e6c84; }
  pre.diff { background: #fbfcfe; border: 1px solid #d8dde6; border-radius: 6px; padding: 10px; overflow-x: auto; font-size: 12px; line-height: 1.45; }
  .diff span { display: block; white-space: pre-wrap; }
  .diff .add { background: #e6f7ec; } .diff .del { background: #fde8e7; } .diff .ctx { color: #44546f; }
  .cell-ok { color: #2e844a; } .cell-diff { color: #b95e04; } .cell-miss { color: #97a0af; } .cell-base { color: #0070d2; }
`;

function docShell(title, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>${REPORT_CSS}</style></head><body>${body}</body></html>`;
}

function unifiedDiff(base, target) {
  let html = '<pre class="diff">';
  for (const part of diffLines(base || '', target || '')) {
    const cls = part.added ? 'add' : part.removed ? 'del' : 'ctx';
    const sign = part.added ? '+' : part.removed ? '-' : ' ';
    const lines = part.value.replace(/\n$/, '').split('\n');
    for (const ln of lines) html += `<span class="${cls}">${esc(sign + ' ' + ln)}</span>`;
  }
  return html + '</pre>';
}

function statusText(r) {
  if (r.error) return `<span class="err">error: ${esc(r.error)}</span>`;
  if (r.isBase) return '<span class="muted">base</span>';
  if (!r.present) return '<span class="warn">not present</span>';
  if (r.stats?.identical) return '<span class="ok">identical</span>';
  if (r.stats && r.stats.added != null)
    return `<span class="warn">+${r.stats.added} / −${r.stats.removed} lines</span>`;
  return '<span class="warn">differs</span>';
}

export function buildCompareReport(result, when) {
  const base = result.results.find((r) => r.isBase);
  const rows = result.results
    .map((r) => `<tr><td>${esc(r.label)}${r.isBase ? ' (base)' : ''}</td><td>${statusText(r)}</td></tr>`)
    .join('');

  const diffs = result.results
    .filter((r) => !r.isBase)
    .map((r) => {
      let block;
      if (r.error) block = `<p class="err">Error: ${esc(r.error)}</p>`;
      else if (!base?.present) block = `<p class="warn">Component not present in base org.</p>`;
      else if (!r.present) block = `<p class="warn">Not present in ${esc(r.label)}.</p>`;
      else if (r.stats?.identical) block = `<p class="ok">Identical to base.</p>`;
      else block = unifiedDiff(base.content, r.content);
      return `<h2>${esc(base.label)} → ${esc(r.label)}</h2>${block}`;
    })
    .join('');

  const body = `
    <h1>Metadata comparison report</h1>
    <p class="meta">${esc(result.type)} · <strong>${esc(result.fullName)}</strong> · base: ${esc(
    base?.label || '—'
  )} · generated ${esc(when)}</p>
    <table><thead><tr><th>Org</th><th>Status vs base</th></tr></thead><tbody>${rows}</tbody></table>
    ${diffs}`;
  return docShell(`${result.type} ${result.fullName}`, body);
}

export function buildMatrixReport(data, when) {
  const baseIds = new Set(data.orgs.filter((o) => o.isBase).map((o) => o.orgId));
  const head = `<tr><th>Component</th>${data.orgs
    .map((o) => `<th>${esc(o.label)}${o.isBase ? ' (base)' : ''}</th>`)
    .join('')}</tr>`;

  const cellText = (cell, isBase) => {
    if (cell.error) return '<span class="err">!</span>';
    if (!cell.present) return '<span class="cell-miss">–</span>';
    if (isBase) return '<span class="cell-base">● base</span>';
    if (cell.identical) return '<span class="cell-ok">✓ identical</span>';
    return '<span class="cell-diff">≠ differs</span>';
  };

  const rows = data.components
    .map(
      (c) =>
        `<tr><td>${esc(c.fullName)}</td>${c.cells
          .map((cell) => `<td>${cellText(cell, baseIds.has(cell.orgId))}</td>`)
          .join('')}</tr>`
    )
    .join('');

  const body = `
    <h1>Metadata matrix report</h1>
    <p class="meta">${esc(data.type)} · ${data.components.length} components · generated ${esc(when)}</p>
    <table><thead>${head}</thead><tbody>${rows}</tbody></table>`;
  return docShell(`${data.type} matrix`, body);
}
