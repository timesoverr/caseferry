import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/caseferry.js', import.meta.url));
const base = realpathSync(dirname(fileURLToPath(import.meta.url)));
const suite = (body) => '<testsuite>' + body + '</testsuite>';
const one = '<testcase name="check" classname="cart"/>';
const two = '<testcase name="check" classname="cart"><failure>private output</failure></testcase>';

function fixture(t) {
  const cwd = mkdtempSync(join(base, '.cli-'));
  t.after(() => {
    assert.equal(dirname(resolve(cwd)), base);
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  });
  function put(path, data) {
    const file = join(cwd, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data);
    return file;
  }
  function run(status, ...args) {
    const child = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', timeout: 20_000 });
    assert.ifError(child.error);
    assert.equal(child.status, status, 'caseferry ' + args.join(' ') + '\n' + child.stderr + child.stdout);
    if (status === 2) {
      assert.match(child.stderr, /^caseferry: /);
      assert.equal(child.stdout, '');
    } else assert.equal(child.stderr, '');
    return child;
  }
  return { cwd, put, run };
}

test('usage, version, option errors and explicit end of options', (t) => {
  const { put, run } = fixture(t);
  assert.match(run(0, '--help').stdout, /Usage: caseferry/);
  assert.equal(run(0, '--version').stdout, '0.1.0\n');
  put('-one.xml', suite(one));
  run(0, '--', '-one.xml');
  for (const args of [
    [],
    ['--wat'],
    ['--format', 'xml'],
    ['--key', 'suite'],
    ['--output'],
    ['--fail-on', 'none'],
    ['--write', '--help'],
    ['--key=class', '--key=name'],
  ]) {
    run(2, ...args);
  }
});

test('directory order, Unicode and space paths, duplicate arguments and private output', (t) => {
  const { cwd, put, run } = fixture(t);
  put('结果 1/shard/report.XML', suite(two));
  put('结果 1/shard.xml', '\ufeff' + suite(one));
  put('结果 1/ignore.txt', 'not XML');
  const { stdout } = run(1, '--format=json', '结果 1', '结果 1/shard.xml', '结果 1');
  const report = JSON.parse(stdout);
  assert.deepEqual(
    report.sources.map((s) => s.name),
    ['shard.xml', 'shard/report.XML'],
  );
  assert.equal(report.summary.hidden, 1);
  assert.ok(!stdout.includes(cwd) && !stdout.includes('private output'));
  const reversed = run(0, '--format', 'json', '结果 1/shard/report.XML', '结果 1');
  assert.deepEqual(
    JSON.parse(reversed.stdout).cases.map((c) => c.status),
    ['failed', 'passed'],
  );
});

test('two distinct same-basename files are retained and hard links count once', (t) => {
  const { cwd, put, run } = fixture(t);
  const a = put('a/report.xml', suite(one));
  const b = put('b/report.xml', suite(two));
  linkSync(a, join(cwd, 'alias.xml'));
  const report = JSON.parse(run(1, '--format=json', a, b, 'alias.xml').stdout);
  assert.equal(report.sources.length, 2);
  assert.notEqual(report.sources[0].name, report.sources[1].name);
  assert.equal(report.summary.hidden, 1);
});

test('gate choices and key choice are independent', (t) => {
  const { put, run } = fixture(t);
  put('unknown.xml', suite('<testcase name="x"><custom/></testcase>'));
  run(1, 'unknown.xml');
  run(0, '--fail-on', 'never', 'unknown.xml');
  put('a.xml', suite(one + two.replace('cart', 'order')));
  run(0, 'a.xml');
  run(1, '--key', 'name', 'a.xml');
  run(0, '--key', 'name', '--fail-on', 'order', 'a.xml');
  put('shard.xml', suite(two));
  run(1, '--fail-on', 'order', 'shard.xml', 'a.xml');
  run(1, '--fail-on', 'failure', 'a.xml');
  put('b.xml', suite(one + one));
  run(0, 'b.xml');
  run(1, '--fail-on', 'collision', 'b.xml');
  put('c.xml', '<testsuite tests="8"><testcase name="x"><aborted/></testcase></testsuite>');
  run(1, 'c.xml');
  run(1, '--fail-on', 'warning', 'c.xml');
  run(0, '--fail-on', 'failure', 'c.xml');
  run(0, '--fail-on', 'never', '--key=name', 'a.xml', 'b.xml', 'c.xml');
});

test('text identifies later failures, limits details to 20, and sanitizes terminal controls', (t) => {
  const { put, run } = fixture(t);
  const fail = '<testcase name="oops&#10;::warning::foo ##vso[task]&#x9b;"><error/></testcase>';
  put('broken.xml', suite(fail.repeat(23)));
  const output = run(1, 'broken.xml').stdout;
  assert.match(output, /22 hidden failures/);
  assert.equal(output.match(/hidden error \| broken\.xml:1/g).length, 20);
  assert.doesNotMatch(output, /^::warning|##vso\[|\u009b/m);
  const { stdout } = run(1, '--format=json', 'broken.xml');
  assert.doesNotMatch(stdout, /##vso\[|\u009b/);
  assert.equal(JSON.parse(stdout).cases[0].name, 'oops\n::warning::foo ##vso[task]\u009b');
});

test('exports remain usable after gate failure, with no overwrite of existing destinations', (t) => {
  const { cwd, put, run } = fixture(t);
  const initial = suite(one + two);
  const input = put('a.xml', initial);
  const out = join(cwd, 'new dir');
  const report = join(cwd, 'report.md');
  const args = ['--write', out, '--format', 'markdown', '--output', report, input];
  assert.equal(run(1, ...args).stdout, '');
  assert.deepEqual(readdirSync(out).sort(), ['mapping.json', 'normalized.xml']);
  const md = readFileSync(report, 'utf8');
  assert.equal(md, run(1, '--format', 'markdown', input).stdout);
  assert.match(md, /Caseferry/);
  assert.equal(JSON.parse(readFileSync(join(out, 'mapping.json'), 'utf8')).length, 2);
  run(0, '--key=name', '--fail-on=collision', out);
  run(2, '--write', out, input);
  run(2, '--output', input, '--write', 'unused', input);
  assert.ok(!existsSync(join(cwd, 'unused')));
  run(2, '--write', 'same', '--output', './same', input);
  assert.equal(readFileSync(input, 'utf8'), initial);
  assert.equal(readFileSync(report, 'utf8'), md);
});

test('bad XML, empty directories, invalid UTF-8 and missing files fail before writing', (t) => {
  const { cwd, put, run } = fixture(t);
  put('empty/ignore', 'no xml');
  put('bad.xml', '<testsuite>');
  put('encoding.xml', Buffer.from([0xc3, 0x28]));
  assert.match(run(2, 'encoding.xml').stderr, /UTF-8/);
  for (const path of ['bad.xml', 'empty', 'absent.xml']) run(2, '--write', 'dest', '--output', 'out', path);
  assert.deepEqual(readdirSync(cwd).sort(), ['bad.xml', 'empty', 'encoding.xml']);
});

test('reject links in explicit paths and skip them while walking directories', (t) => {
  const { cwd, put, run } = fixture(t);
  put('real/data.xml', suite(two));
  put('reports/one.xml', suite(one));
  symlinkSync(
    join(cwd, 'real'),
    join(cwd, 'reports/link'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  run(0, 'reports');
  run(2, 'reports/link');
  run(2, 'reports/link/data.xml');
  run(2, '--output', 'reports/link/new', 'reports');
  assert.ok(!existsSync(join(cwd, 'real/new')));
});

test('file and byte limits reject boundary sizes before decoding', (t) => {
  const { put, run } = fixture(t);
  for (let i = 0; i < 257; i++) put('many/' + i + '.xml', suite(one));
  assert.match(run(2, 'many').stderr, /256/);
  const first = put('big/one.xml', '');
  truncateSync(first, 30_000_000);
  assert.match(run(2, 'big').stderr, /30,000,000/);
  truncateSync(first, 25_000_000);
  for (let i = 0; i < 3; i++) truncateSync(put('big/' + i + '.xml', ''), 25_000_000);
  assert.match(run(2, 'big').stderr, /100,000,000/);
});
