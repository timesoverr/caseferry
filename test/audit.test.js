import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { audit, analyze, markdown, project } from '../src/index.js';

const dir = new URL('../examples/', import.meta.url);
const files = readdirSync(dir)
  .sort()
  .map((name) => ({ name, xml: readFileSync(new URL(name, dir), 'utf8') }));
const single = (xml) => [{ name: 'test.xml', xml: '<testsuite>' + xml + '</testsuite>' }];
test('preflight counts later failures and non-failing winners separately', () => {
  const report = audit(files);
  assert.deepEqual(report.summary, {
    total: 18,
    ignored: 5,
    groups: 4,
    hidden: 3,
    masked: 3,
    failures: 4,
    aborted: 1,
    unknown: 0,
    retries: 1,
    warnings: 0,
    sensitive: 3,
  });
  assert.equal(analyze(report, 'name').summary.hidden, 4);
  assert.equal(audit(files.slice().reverse()).summary.hidden, 1);
  assert.equal(report.cases[6].source, '02-firefox.xml');
  assert.equal(report.cases[6].line, 4);
});
test('a failure followed by another failure is hidden, but not a masked group', () => {
  const r = audit(single('<testcase name="x"><failure/></testcase><testcase name="x"><error/></testcase>'));
  assert.equal(r.summary.hidden, 1);
  assert.equal(r.summary.masked, 0);
});
test('order sensitivity is invariant under reordering, including same-file repeats', () => {
  const pass = '<testcase name="x"/>';
  const fail = '<testcase name="x"><failure/></testcase>';
  const f = (name, body) => ({ name, xml: single(body)[0].xml });
  const a = f('a', pass + fail),
    b = f('b', pass),
    c = f('c', fail + pass);
  assert.equal(audit([a, b]).summary.sensitive, 0);
  assert.equal(audit([a, b]).groups[0].witness, null);
  for (const order of [
    [a, b, c],
    [b, c, a],
    [c, a, b],
    [b, a, c],
    [a, c, b],
    [c, b, a],
  ]) {
    const r = audit(order);
    assert.equal(r.summary.sensitive, 1);
    const winner = r.cases[r.groups[0].witness].source;
    const moved = order.slice().sort((x, y) => Number(y.name === winner) - Number(x.name === winner));
    assert.notEqual(audit(moved).summary.hidden, r.summary.hidden);
  }
});
test('tuple keys do not conflate delimiters or spaces', () => {
  const r = audit(
    single(
      '<testcase classname="a" name="b:c"/><testcase classname="a:b" name="c"/><testcase classname="a:b" name="c "/>',
    ),
  );
  assert.equal(r.summary.groups, 0);
});
test('normalized XML has no repeated names even with adversarial suffixes and missing names', () => {
  const input = [
    'x',
    'x',
    'x [cf-2]',
    '',
    '(unnamed)',
    '(unnamed) [cf-2]',
    '&amp;&quot;&lt;&#13;&#10;&#9;中',
    'x',
  ];
  const r = audit(single(input.map((name) => '<testcase name="' + name + '"/>').join('')));
  const { xml, mapping } = project(r);
  const after = audit([{ name: 'new', xml }], { key: 'name' });
  assert.equal(after.summary.groups, 0);
  assert.equal(after.summary.warnings, 0);
  assert.equal(after.summary.total, input.length);
  assert.equal(mapping[2].normalized.name, 'x [cf-2]');
  assert.deepEqual(
    mapping.map((row) => row.original),
    r.cases,
  );
  assert.deepEqual(
    mapping.map((row) => row.normalized.name),
    after.cases.map((c) => c.name),
  );
  assert.equal(project(after).xml, xml);
});
test('projection is conservative and drops sensitive message content', () => {
  const r = audit(
    single(
      '<testcase name="x"><aborted/></testcase><testcase name="y"><pending/></testcase><testcase name="z"><failure message="private">private</failure><system-out>private</system-out></testcase>',
    ),
  );
  const p = project(r);
  const after = audit([{ name: 'x', xml: p.xml }]);
  assert.deepEqual(
    after.cases.map((c) => c.status),
    ['skipped', 'error', 'failed'],
  );
  assert.equal(after.summary.warnings, 0);
  assert.doesNotMatch(JSON.stringify([p, r, markdown(r)]), /private/);
});
test('Markdown table cells keep hostile names as inert text', () => {
  const xml = '<testcase name="&lt;img src=x&gt;&#10;::warning:: | @all"/>'.repeat(2);
  const md = markdown(audit(single(xml)));
  assert.doesNotMatch(md, /<img|\n::warning|@all/);
  assert.match(md, /&#124;/);
});
test('invalid files cannot yield partial reports', () => {
  assert.throws(() => audit([...files, { name: 'bad.xml', xml: 'x' }]), /bad.xml/);
  assert.throws(() => audit([files[0], files[0]]), /Duplicate source/);
  assert.throws(() => audit([]));
  assert.throws(() => audit(files, { key: 'partial' }));
  assert.throws(() => audit(Array(257).fill(files[0])));
});
test('many duplicates avoid quadratic suffix search', () => {
  const count = 5000;
  const { xml } = project(audit(single('<testcase name="abc"/>'.repeat(count))));
  assert.equal(audit([{ name: 'out', xml }], { key: 'name' }).summary.groups, 0);
});
