#!/usr/bin/env node
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, parse, resolve, sep } from 'node:path';
import { audit, project, markdown, limits, failed } from '../src/index.js';

const HELP = `Caseferry 0.1.0 · Check JUnit XML before reports are merged

Usage: caseferry [options] <file-or-directory>...

  --key       class | name                                   default: class
  --format    text | json | markdown                         default: text
  --fail-on   hidden | order | collision | failure | warning | never  default: hidden
  --write     DIR    Create DIR with normalized.xml and mapping.json
  --output    FILE   Write the report to a new file instead of stdout
  -h, --help         Show this help
  -v, --version      Print the version

Inputs follow argument order. Directories expand recursively in relative
path order (*.xml). Repeated files count once. Use -- before dash-prefixed
paths. The output locations must be new, with existing parent directories.

Exit 0: gate passed. Exit 1: gate failed. Exit 2: invalid input or I/O.
The hidden gate includes hidden failures, aborted tests and unknown outcomes.
`;

function parseArgs(args) {
  const options = { key: 'class', format: 'text', 'fail-on': 'hidden', paths: [] };
  const choices = new Map([
    ['key', ['class', 'name']],
    ['format', ['text', 'json', 'markdown']],
    ['fail-on', ['hidden', 'order', 'collision', 'failure', 'warning', 'never']],
    ['write', null],
    ['output', null],
  ]);
  const seen = new Set();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      options.paths.push(...args.slice(i + 1));
      break;
    }
    if (arg === '--help' || arg === '-h') return { info: HELP };
    if (arg === '--version' || arg === '-v') return { info: '0.1.0\n' };
    if (!arg.startsWith('-')) {
      options.paths.push(arg);
      continue;
    }
    const [flag] = arg.split('=', 1);
    const key = flag.slice(2);
    if (!flag.startsWith('--') || !choices.has(key)) throw new Error('Unknown option ' + flag);
    if (seen.has(key)) throw new Error('Repeated option ' + flag);
    seen.add(key);
    const value = arg === flag ? args[++i] : arg.slice(flag.length + 1);
    if (!value || (arg === flag && value.startsWith('-'))) throw new Error('Missing value for ' + flag);
    const valid = choices.get(key);
    if (valid && !valid.includes(value)) throw new Error(flag + ' expects ' + valid.join(' | '));
    options[key] = value;
  }
  if (!options.paths.length || options.paths.includes(''))
    throw new Error('Provide a file or directory. See --help.');
  return options;
}

// Check each component: O_NOFOLLOW only protects the final path segment.
function checkParents(path) {
  const parent = dirname(path);
  let current = parse(parent).root;
  for (const part of parent.slice(current.length).split(sep)) {
    if (!part) continue;
    current = join(current, part);
    const entry = lstatSync(current);
    if (entry.isSymbolicLink()) throw new Error('Symbolic links are not supported.');
    if (!entry.isDirectory()) throw new Error('Expected a parent directory.');
  }
}

function readXml(path, name, stat) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const actual = fstatSync(fd, { bigint: true });
    if (
      !actual.isFile() ||
      actual.dev !== stat.dev ||
      actual.ino !== stat.ino ||
      actual.size !== stat.size
    ) {
      throw new Error(name + ' changed before it could be read.');
    }
    // Read at most one byte past the measured length, even if a file grows.
    const bytes = Buffer.alloc(Number(stat.size) + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (!n) break;
      offset += n;
    }
    if (offset !== bytes.length - 1) throw new Error(name + ' changed while reading.');
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, offset));
    } catch {
      throw new Error(name + ' is not valid UTF-8.');
    }
  } finally {
    closeSync(fd);
  }
}

function collect(inputs) {
  const seen = new Set();
  const labels = new Set();
  const files = [];
  let total = 0n;
  function visit(path, label, explicit) {
    const stat = lstatSync(path, { bigint: true });
    if (stat.isSymbolicLink()) {
      if (explicit) throw new Error('Symbolic links are not supported.');
      return;
    }
    const id = stat.ino ? stat.dev + ':' + stat.ino : path;
    if (seen.has(id)) return;
    if (stat.isDirectory()) {
      seen.add(id);
      // Sorting directory names with their slash gives global path order.
      const entries = readdirSync(path, { withFileTypes: true })
        .filter((e) => e.isDirectory() || (e.isFile() && /\.xml$/i.test(e.name)))
        .map((e) => e.name + (e.isDirectory() ? '/' : ''))
        .sort();
      for (const entry of entries) {
        visit(resolve(path, entry), (explicit ? '' : label) + entry, false);
      }
      return;
    }
    if (!stat.isFile()) throw new Error('Expected a regular file.');
    seen.add(id);
    if (files.length >= limits.files) throw new Error('At most 256 input files are allowed.');
    if (stat.size >= limits.perFile) throw new Error('Each file must be under 30,000,000 bytes.');
    total += stat.size;
    if (total >= limits.total) throw new Error('Combined input must be under 100,000,000 bytes.');
    let name = label;
    for (let i = 2; labels.has(name); i++) name = i + '/' + label;
    labels.add(name);
    files.push({ path, name, stat });
  }
  for (const input of inputs) {
    const path = resolve(input);
    checkParents(path);
    visit(path, basename(path), true);
  }
  if (!files.length) throw new Error('No XML input files found.');
  return files.map(({ path, name, stat }) => ({ name, xml: readXml(path, name, stat) }));
}

// Keep terminal sequences and CI logging commands inert, even in test names.
function safe(value) {
  return String(value)
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/##(?=vso\[|\[)/gi, '# #')
    .replace(/^(\s*)::/, '$1: :');
}

function label(value) {
  return safe(value.length > 160 ? value.slice(0, 159) + '…' : value);
}

function json(data) {
  return JSON.stringify(data, null, 2).replace(
    /[\u007f-\u009f\u2028-\u202e\u2066-\u2069]|#(?=#(?:vso)?\[)/gi,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
  );
}

function text(report) {
  const s = report.summary;
  const lines = [
    `Caseferry | ${s.total} tests in ${report.sources.length} file${report.sources.length === 1 ? '' : 's'} | key=${report.key}`,
    `${s.groups} collision groups | ${s.hidden} hidden failures | ${s.failures} failures | ${s.aborted} aborted | ${s.warnings} warnings`,
  ];
  lines.push(`${s.sensitive} order-sensitive groups | ${s.unknown} unknown`);
  if (s.sensitive) {
    const { indices, witness } = report.groups.find((g) => g.witness !== null);
    const alt = report.cases[witness],
      winner = report.cases[indices[0]];
    lines.push(
      `  order check | ${label(alt.name)} | moving ${label(alt.source)} first changes ${winner.status} to ${alt.status}`,
    );
  }
  let shown = 0;
  for (const { indices } of report.groups) {
    const first = report.cases[indices[0]];
    for (const index of indices.slice(1)) {
      const test = report.cases[index];
      if (!failed(test)) continue;
      const title = [test.classname, test.name].filter(Boolean).map(label).join(' / ');
      lines.push(
        `  hidden ${test.status} | ${label(test.source)}:${test.line} | ${title}` +
          ` | first ${first.status} at ${label(first.source)}:${first.line}`,
      );
      if (++shown === 20) break;
    }
    if (shown === 20) break;
  }
  if (s.hidden > shown) lines.push(`  ... and ${s.hidden - shown} more. Use --format json for details.`);
  if (s.aborted) {
    const first = report.cases.find((c) => c.status === 'aborted');
    lines.push(`  first aborted | ${label(first.source)}:${first.line} | ${label(first.name)}`);
  }
  if (s.warnings) {
    const first = report.warnings[0];
    lines.push(
      `  first warning | ${label(first.source)}:${first.line} | ${first.code} | ${safe(first.message)}`,
    );
  }
  return lines.join('\n');
}

function main(args) {
  const opts = parseArgs(args);
  if (opts.info) {
    process.stdout.write(opts.info);
    return 0;
  }
  if (opts.output) opts.output = resolve(opts.output);
  if (opts.write) opts.write = resolve(opts.write);
  const destinations = [opts.output, opts.write].filter(Boolean);
  const paths = process.platform === 'win32' ? destinations.map((p) => p.toLowerCase()) : destinations;
  if (new Set(paths).size < paths.length) throw new Error('Use different output destinations.');
  for (const path of destinations) {
    checkParents(path);
    if (lstatSync(path, { throwIfNoEntry: false }))
      throw new Error('Output already exists. Choose a new path.');
  }

  const report = audit(collect(opts.paths), { key: opts.key });
  const s = report.summary;
  const gateFailed = {
    hidden: s.hidden || s.aborted || s.unknown,
    collision: s.groups,
    failure: s.failures,
    order: s.sensitive,
    warning: s.warnings,
    never: false,
  }[opts['fail-on']];
  const result = { text, json, markdown }[opts.format](report).trimEnd() + '\n';
  const write = (path, content) => writeFileSync(path, content, { flag: 'wx', mode: 0o600 });
  if (opts.write) {
    const { xml, mapping } = project(report);
    mkdirSync(opts.write, { mode: 0o700 });
    write(join(opts.write, 'normalized.xml'), xml);
    write(join(opts.write, 'mapping.json'), json(mapping) + '\n');
  }
  if (opts.output) write(opts.output, result);
  else if (opts.format === 'markdown') process.stdout.write(result.split('\n').map(safe).join('\n'));
  else process.stdout.write(result);
  return gateFailed ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (err) {
  const target = err.path ? ' for ' + basename(err.path) : '';
  const message = err.syscall ? `File operation failed${target} (${err.code}).` : err.message;
  process.stderr.write('caseferry: ' + safe(message) + '\n');
  process.exitCode = 2;
}
