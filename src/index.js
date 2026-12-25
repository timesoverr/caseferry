import { parseReport } from './parse.js';

export const limits = Object.freeze({
  files: 256,
  perFile: 30_000_000,
  total: 100_000_000,
  cases: 100_000,
});
export const failed = (c) => c.status === 'failed' || c.status === 'error';

// No fuzzy name cleanup: even punctuation can identify a parameterized case.
export function audit(files, { key = 'class' } = {}) {
  if (!Array.isArray(files) || !files.length || files.length > limits.files) {
    throw new Error('Supply 1 to 256 JUnit files.');
  }
  const encoder = new TextEncoder();
  let size = 0,
    metadata = 0;
  const cases = [],
    warnings = [],
    sources = [];
  const labels = new Set();
  for (const file of files) {
    if (!file || typeof file.name !== 'string' || !file.name.trim() || typeof file.xml !== 'string') {
      throw new TypeError('Each input needs a source name and an XML string.');
    }
    if (labels.has(file.name)) throw new Error('Duplicate source label: ' + file.name);
    labels.add(file.name);
    const bytes = encoder.encode(file.xml).length;
    size += bytes;
    if (bytes >= limits.perFile || size >= limits.total)
      throw new Error('JUnit input exceeds size limits.');
    let parsed;
    try {
      parsed = parseReport(file);
    } catch (error) {
      throw new Error(file.name + ': ' + error.message, { cause: error });
    }
    if (cases.length + parsed.cases.length > limits.cases) throw new Error('More than 100,000 cases.');
    sources.push({ name: file.name, count: parsed.cases.length });
    for (const c of parsed.cases) {
      metadata += c.suite.length + c.source.length + c.name.length + c.classname.length + c.file.length;
      if (metadata > 16_000_000) throw new Error('Expanded metadata exceeds 16 million characters.');
      cases.push(c);
    }
    for (const w of parsed.warnings) warnings.push(w);
  }
  return analyze({ sources, cases, warnings }, key);
}

// Model a first-result-wins consumer. Never discard the underlying evidence.
export function analyze({ sources, cases, warnings }, key = 'class') {
  if (!['class', 'name'].includes(key)) throw new Error('Key must be class or name.');
  const buckets = new Map();
  const summary = {
    total: cases.length,
    groups: 0,
    hidden: 0,
    masked: 0,
    failures: 0,
    aborted: 0,
    unknown: 0,
    warnings: warnings.length,
    ignored: 0,
    retries: 0,
    sensitive: 0,
  };
  cases.forEach((c, i) => {
    const id = key === 'class' ? JSON.stringify([c.classname, c.name]) : c.name;
    if (!buckets.has(id)) buckets.set(id, []);
    buckets.get(id).push(i);
    if (failed(c)) summary.failures++;
    if (c.status === 'aborted') summary.aborted++;
    if (c.status === 'unknown') summary.unknown++;
    summary.retries += c.retries;
  });
  const groups = [];
  for (const indices of buckets.values()) {
    if (indices.length < 2) continue;
    const hidden = indices.slice(1).filter((i) => failed(cases[i])).length;
    const masked = hidden > 0 && !failed(cases[indices[0]]);
    summary.ignored += indices.length - 1;
    summary.hidden += hidden;
    if (masked) summary.masked++;
    // For any file permutation only the first match within each file can win.
    // Find one file whose promotion would flip the visible failure bit.
    const seen = new Set();
    const firstFailed = failed(cases[indices[0]]);
    let witness = null;
    for (const i of indices) {
      const c = cases[i];
      if (seen.has(c.source)) continue;
      seen.add(c.source);
      if (failed(c) !== firstFailed) {
        witness = i;
        break;
      }
    }
    if (witness !== null) summary.sensitive++;
    groups.push({ indices, hidden, masked, witness });
  }
  groups.sort(
    (a, b) => Number(b.masked) - Number(a.masked) || b.hidden - a.hidden || a.indices[0] - b.indices[0],
  );
  summary.groups = groups.length;
  return { version: 1, key, sources, summary, cases, groups, warnings };
}

function attribute(value) {
  return String(value).replace(/[&<>"'\t\n\r]/g, (char) => '&#' + char.charCodeAt(0) + ';');
}

// Preserve original names wherever possible, including names that look like our suffix.
export function project(report) {
  const reserved = new Set(report.cases.map((c) => c.name).filter((n) => n.trim()));
  const serials = new Map();
  const mapping = [];
  let failures = 0,
    errors = 0,
    skipped = 0;
  const rows = report.cases.map((c, index) => {
    const base = c.name.trim() ? c.name : '(unnamed)';
    let serial = serials.get(base) || 0;
    let name;
    do {
      serial++;
      name = serial === 1 ? base : base + ' [cf-' + serial + ']';
    } while (reserved.has(name) && (serial > 1 || base !== c.name));
    serials.set(base, serial);
    reserved.add(name);
    const classname = c.classname || 'caseferry';
    const status = c.status === 'aborted' ? 'skipped' : c.status === 'unknown' ? 'error' : c.status;
    mapping.push({ index, original: { ...c }, normalized: { classname, name, status } });
    const time = c.time == null ? '' : ' time="' + attribute(c.time) + '"';
    const tag =
      '  <testcase classname="' + attribute(classname) + '" name="' + attribute(name) + '"' + time;
    if (status === 'passed') return tag + '/>';
    const result = status === 'failed' ? 'failure' : status;
    if (result === 'failure') failures++;
    if (result === 'error') errors++;
    if (result === 'skipped') skipped++;
    return (
      tag +
      '><' +
      result +
      '>Caseferry: ' +
      c.status +
      ' (record ' +
      (index + 1) +
      ')</' +
      result +
      '></testcase>'
    );
  });
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuite name="caseferry" tests="' +
      rows.length +
      '" failures="' +
      failures +
      '" errors="' +
      errors +
      '" skipped="' +
      skipped +
      '">',
    ...rows,
    '</testsuite>',
    '',
  ].join('\n');
  return { xml, mapping };
}

// Use fixed HTML tags inside Markdown cells. Keep untrusted input on one line.
function cell(v) {
  const clean = String(v).replace(
    /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/gu,
    ' ',
  );
  return (
    '<code>' +
    clean.slice(0, 175).replace(/[^\p{L}\p{N} .:/_-]/gu, (s) => '&#' + s.codePointAt(0) + ';') +
    (clean.length > 175 ? '…' : '') +
    '</code>'
  );
}

export function markdown({ key, cases, groups, summary: s, warnings }) {
  const lines = [
    '## Caseferry · JUnit preflight',
    '',
    'First occurrence wins by **' + (key === 'class' ? 'classname + name' : 'name') + '** in input order.',
    '',
    s.total +
      ' records · ' +
      s.failures +
      ' failures/errors · **' +
      s.hidden +
      ' failure records at risk** · ' +
      s.masked +
      ' keys with a non-failing first result.',
    '',
    s.groups +
      ' duplicate groups · ' +
      s.sensitive +
      ' order-sensitive keys · ' +
      s.ignored +
      ' later records · ' +
      s.aborted +
      ' aborted · ' +
      s.unknown +
      ' unknown · ' +
      s.retries +
      ' retry markers · ' +
      s.warnings +
      ' warnings.',
    '',
  ];
  if (groups.length) {
    lines.push('| Test | First result | Later failures | Later records |', '| --- | --- | ---: | ---: |');
    for (const { indices, hidden } of groups.slice(0, 50)) {
      const c = cases[indices[0]];
      lines.push(
        '| ' +
          cell(key === 'class' ? c.classname + ' / ' + c.name : c.name) +
          ' | ' +
          c.status +
          ' · ' +
          cell(c.source + ':' + c.line) +
          ' | ' +
          hidden +
          ' | ' +
          (indices.length - 1) +
          ' |',
      );
    }
    if (groups.length > 50) lines.push('', 'First 50 groups shown.');
    lines.push('');
  }
  const attention = new Set(groups.flatMap((g) => g.indices.slice(1).filter((i) => failed(cases[i]))));
  cases.forEach((c, i) => {
    if (['aborted', 'unknown'].includes(c.status)) attention.add(i);
  });
  if (attention.size) {
    lines.push('### Inspect these results', '');
    for (const i of [...attention].slice(0, 50)) {
      const c = cases[i];
      lines.push('- ' + c.status + ' · ' + cell(c.name) + ' · ' + cell(c.source + ':' + c.line));
    }
    if (attention.size > 50) lines.push('', 'First 50 results shown.');
    lines.push('');
  }
  for (const w of warnings.slice(0, 20))
    lines.push('- ' + cell(w.code) + ' · ' + cell(w.source + ':' + w.line) + ' · ' + cell(w.message));
  if (warnings.length > 20) lines.push('', 'First 20 warnings shown.');
  lines.push(
    '',
    'This simulation does not replace the original test exit code. Review the input order and keep the original XML.',
    '',
  );
  return lines.join('\n');
}
