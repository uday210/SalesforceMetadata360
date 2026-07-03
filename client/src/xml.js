const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const INDENT = '    ';

/**
 * Render a value fetched from the Metadata API (already a JS object) as
 * Salesforce-style XML. Keys are sorted for stable diffs, matching the JSON
 * view. This is a faithful readable rendering, not guaranteed byte-identical to
 * Salesforce's canonical source format.
 */
function build(value, key, level) {
  const pad = INDENT.repeat(level);
  if (value === null || value === undefined) return `${pad}<${key}/>\n`;
  if (Array.isArray(value)) {
    // Repeat the element once per array item (how SF represents collections).
    return value.map((v) => build(v, key, level)).join('');
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value);
    if (keys.length === 0) return `${pad}<${key}/>\n`;
    const inner = keys
      .sort()
      .map((k) => build(value[k], k, level + 1))
      .join('');
    return `${pad}<${key}>\n${inner}${pad}</${key}>\n`;
  }
  return `${pad}<${key}>${esc(value)}</${key}>\n`;
}

export function jsonToXml(jsonString, rootName) {
  if (!jsonString) return '';
  let obj;
  try {
    obj = JSON.parse(jsonString);
  } catch {
    return jsonString; // not JSON — show as-is
  }
  const root = rootName || 'metadata';
  const inner = Object.keys(obj)
    .sort()
    .map((k) => build(obj[k], k, 1))
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="http://soap.sforce.com/2006/04/metadata">\n${inner}</${root}>\n`;
}
