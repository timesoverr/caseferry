import { SaxesParser } from 'saxes';

const MAX_DEPTH = 128;
const MAX_CASES = 100_000;
const MAX_WARNINGS = 1_000;
const OUTCOMES = new Map([
  ['failure', 'failed'],
  ['error', 'error'],
  ['skipped', 'skipped'],
  ['aborted', 'aborted'],
]);
const STATUS_ATTRIBUTES = new Map([
  ['passed', 'passed'],
  ['pass', 'passed'],
  ['success', 'passed'],
  ['failed', 'failed'],
  ['fail', 'failed'],
  ['failure', 'failed'],
  ['error', 'error'],
  ['aborted', 'aborted'],
  ['cancelled', 'aborted'],
  ['canceled', 'aborted'],
  ['skipped', 'skipped'],
  ['skip', 'skipped'],
  ['ignored', 'skipped'],
  ['notrun', 'skipped'],
  ['disabled', 'skipped'],
  ['suppressed', 'skipped'],
]);
const METADATA = new Set(['properties', 'system-out', 'system-err', 'attachments']);
const PRIORITY = ['error', 'failed', 'unknown', 'aborted', 'skipped', 'passed'];
const COUNT_BY_STATUS = {
  failed: 'failures',
  error: 'errors',
  skipped: 'skipped',
  aborted: 'aborted',
};

function readTime(raw, line, warn) {
  if (raw === undefined) return null;
  const value = raw.trim();
  if (/^[+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value))) {
    return Number(value);
  }
  warn('invalid-time', line, 'Expected a finite, non-negative number of seconds.');
  return null;
}

function newSuite(tag, parent, line) {
  const label = tag.local === 'testsuite' ? tag.attributes.name?.value : undefined;
  const prefix = parent?.path || '';
  return {
    kind: 'suite',
    line,
    path: label && prefix ? prefix + ' / ' + label : label || prefix,
    attributes: tag.attributes,
    counts: { tests: 0, failures: 0, errors: 0, skipped: 0, aborted: 0 },
  };
}

function closeSuite(frame, parent, warn) {
  for (const [field, count] of Object.entries(frame.counts)) {
    if (parent) parent.counts[field] += count;
    const value = frame.attributes[field]?.value.trim();
    if (value === undefined) continue;
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
      warn('invalid-count', frame.line, 'Invalid suite count for ' + field + '.');
    } else if (Number(value) !== count) {
      warn(
        'count-mismatch',
        frame.line,
        'Declared ' + field + ' = ' + Number(value) + ', counted ' + count + ' in this subtree.',
      );
    }
  }
}

function newCase(attributes, source, line, suite, warn) {
  const name = attributes.name?.value ?? '';
  if (!name.trim()) warn('missing-name', line, 'Test case has no usable name.');
  const outcomes = new Set();
  for (const key of ['status', 'result', 'outcome', 'success', 'passed']) {
    const value = attributes[key]?.value.trim().toLowerCase();
    if (value === undefined) continue;
    if (key === 'success' || key === 'passed') {
      if (value === 'true' || value === 'false') outcomes.add(value === 'true' ? 'passed' : 'failed');
      else {
        outcomes.add('unknown');
        warn('unknown-status', line, 'Expected a boolean test case ' + key + ' attribute.');
      }
      continue;
    }
    // GoogleTest uses "run" and "completed" even for a failing test.
    if (value === 'run' || value === 'completed') continue;
    const normalized = STATUS_ATTRIBUTES.get(value);
    if (!normalized) warn('unknown-status', line, 'Unrecognized test case ' + key + ' attribute.');
    outcomes.add(normalized ?? 'unknown');
  }
  return {
    kind: 'case',
    outcomes,
    rerun: null,
    record: {
      source,
      line,
      suite,
      classname: attributes.classname?.value ?? '',
      name,
      file: attributes.file?.value ?? '',
      time: readTime(attributes.time?.value, line, warn),
      status: 'unknown',
      retries: 0,
    },
  };
}

function readChild(parent, local, line, warn) {
  if (METADATA.has(local)) return;
  if (parent.kind === 'case') {
    if (OUTCOMES.has(local)) {
      parent.outcomes.add(OUTCOMES.get(local));
      return;
    }
    if (local === 'flakyFailure' || local === 'flakyError') {
      parent.record.retries++;
      return;
    }
    if (local === 'rerunFailure' || local === 'rerunError') {
      parent.record.retries++;
      if (local === 'rerunError') parent.rerun = 'error';
      else parent.rerun ??= 'failed';
      return;
    }
    parent.outcomes.add('unknown');
  }
  warn('unknown-element', line, 'Unrecognized direct child of a test ' + parent.kind + '.');
}

function closeCase(frame, parent, warn) {
  const { record, outcomes, rerun } = frame;
  // Surefire keeps the final failed test's primary failure/error alongside
  // rerun details. A missing primary must never produce an implicit pass.
  if (rerun && !outcomes.has('failed') && !outcomes.has('error')) outcomes.add(rerun);
  if (outcomes.size > 1) {
    warn('ambiguous-status', record.line, 'Conflicting test outcomes. Kept the most severe one.');
  }
  record.status = PRIORITY.find((status) => outcomes.has(status)) ?? 'passed';
  parent.counts.tests++;
  const field = COUNT_BY_STATUS[record.status];
  if (field) parent.counts[field]++;
  return record;
}

/**
 * Read a JUnit XML string without building a DOM. The caller supplies the
 * source label and bounds the file size. Only case identifiers, timings and
 * outcome metadata survive. Parser diagnostics never include XML fragments.
 */
export function parseReport({ name, xml }) {
  if (typeof name !== 'string' || typeof xml !== 'string') {
    throw new TypeError('Expected a report name and XML text.');
  }
  // Direct JavaScript callers can supply unpaired surrogates, unlike a
  // strict UTF-8 decoder. Do not carry them into a normalized XML file.
  if (/[\uD800-\uDFFF]/u.test(xml)) throw new Error('Invalid XML Unicode text.');
  const cases = [];
  const warnings = [];
  const stack = [];
  const parser = new SaxesParser({ xmlns: true });
  let startLine = 1;
  let rootLine = 1;
  let reason;
  function reject(message) {
    reason = message;
    throw new Error(message);
  }
  function warn(code, line, message) {
    if (warnings.length < MAX_WARNINGS) {
      warnings.push({ code, source: name, line, message });
    } else if (warnings.at(-1).code !== 'warnings-truncated') {
      warnings[MAX_WARNINGS - 1] = {
        code: 'warnings-truncated',
        source: name,
        line,
        message: 'Additional warnings for this report were omitted.',
      };
    }
  }

  parser.on('doctype', () => reject('DOCTYPE and DTD declarations are not allowed.'));
  parser.on('xmldecl', (decl) => {
    if (decl.version !== '1.0') reject('Only XML 1.0 is supported.');
    if (decl.encoding && !/^utf-?8$/i.test(decl.encoding)) reject('Only UTF-8 is supported.');
  });
  function checkText(text) {
    const frame = stack.at(-1);
    if (frame?.kind === 'case' && !frame.outcomes.has('unknown') && /\S/.test(text)) {
      frame.outcomes.add('unknown');
      warn('unknown-status', frame.record.line, 'Unexpected text directly inside a test case.');
    }
  }
  parser.on('text', checkText);
  parser.on('cdata', checkText);
  parser.on('opentagstart', () => {
    if (stack.length >= MAX_DEPTH) reject('XML depth exceeds 128 elements.');
    // saxes consumes the delimiter after the tag name before this event.
    startLine = parser.line - (parser.column === 0 ? 1 : 0);
  });
  parser.on('opentag', (tag) => {
    const parent = stack.at(-1);
    const suite = tag.local === 'testsuite' || tag.local === 'testsuites';
    if (!parent) {
      if (!suite) reject('Expected a JUnit testsuite or testsuites root.');
      rootLine = startLine;
    }
    if (parent?.kind === 'ignored') {
      if (parent.opaqueWrapper && (suite || tag.local === 'testcase')) {
        reject('Found a JUnit record inside an unsupported wrapper at line ' + startLine + '.');
      }
      stack.push({ kind: 'ignored', opaqueWrapper: parent.opaqueWrapper });
    } else if (tag.local === 'testcases' && parent?.kind === 'suite') {
      stack.push(newSuite(tag, parent, startLine));
    } else if (suite) {
      if (parent?.kind === 'case') reject('Unexpected JUnit suite inside a test case.');
      stack.push(newSuite(tag, parent, startLine));
    } else if (tag.local === 'testcase') {
      if (parent.kind !== 'suite') reject('Unexpected nested JUnit test case.');
      if (cases.length >= MAX_CASES) reject('Report exceeds 100000 test cases.');
      stack.push(newCase(tag.attributes, name, startLine, parent.path, warn));
    } else {
      readChild(parent, tag.local, startLine, warn);
      stack.push({ kind: 'ignored', opaqueWrapper: parent.kind === 'suite' && !METADATA.has(tag.local) });
    }
  });
  parser.on('closetag', () => {
    const frame = stack.pop();
    const parent = stack.at(-1);
    if (frame.kind === 'suite') closeSuite(frame, parent, warn);
    if (frame.kind === 'case') cases.push(closeCase(frame, parent, warn));
  });
  try {
    parser.write(xml).close();
  } catch {
    throw new Error(reason ?? 'Invalid XML near line ' + parser.line + '.');
  }
  if (cases.length === 0) warn('empty-report', rootLine, 'Report contains no test cases.');
  return { cases, warnings };
}
