import assert from 'node:assert/strict';
import test from 'node:test';
import { parseReport } from '../src/parse.js';

const parse = (xml) => parseReport({ name: 'one.xml', xml });
const wrap = (body) => '<testsuite>' + body + '</testsuite>';
const codes = (report) => report.warnings.map((w) => w.code);

test('testcases containers and FAIL attributes preserve failed records', () => {
  const r = parse(wrap('<testcases><testcase name="x" status="FAIL"/></testcases>'));
  assert.equal(r.cases[0].status, 'failed');
  assert.throws(() => parse(wrap('<custom><more><testcase name="x"/></more></custom>')), /wrapper/);
  assert.equal(parse(wrap('<system-out><testcase name="x"/></system-out>')).cases.length, 0);
});

test('rejects XML 1.1 character rules and conflicting encoding declarations', () => {
  assert.throws(() => parse('<?xml version="1.1"?><testsuite/>'), /XML 1.0/);
  assert.throws(() => parse('<?xml version="1.0" encoding="UTF-16"?><testsuite/>'), /UTF-8/);
});

test('nested and namespaced suites aggregate all descendants and preserve source lines', () => {
  const xml = [
    '\uFEFF<?xml version="1.0"?>',
    '<j:testsuites xmlns:j="urn:junit" tests="3" errors="1" failures="1" skipped="1">',
    '  <j:testsuite name="outer" tests="3">',
    '    <j:testcase name="one"><j:skipped/></j:testcase>',
    '    <j:testsuite name="inner" tests="2" skipped="0">',
    '      <j:testcase',
    '        name="A &amp; B&#10;✓" file="a.py" classname="X" time="2.5e-3">',
    '        <j:error message="sensitive"/>',
    '      </j:testcase>',
    '      <j:testcase name="three"><j:failure/></j:testcase>',
    '    </j:testsuite>',
    '  </j:testsuite>',
    '</j:testsuites>',
  ].join('\r\n');
  const { cases, warnings } = parse(xml);
  assert.deepEqual(warnings, []);
  assert.deepEqual(
    cases.map((c) => c.status),
    ['skipped', 'error', 'failed'],
  );
  assert.deepEqual(cases[1], {
    source: 'one.xml',
    line: 6,
    suite: 'outer / inner',
    classname: 'X',
    name: 'A & B\n✓',
    file: 'a.py',
    time: 0.0025,
    status: 'error',
    retries: 0,
  });
  assert.equal(cases[0].suite, 'outer');
});

test('keeps each duplicate and ignores logs, trace bodies and properties', () => {
  const report = parse(
    wrap(
      '<properties><property name="secret" value="secret"/></properties>' +
        '<testcase name="duplicate"><system-out><![CDATA[<failure>secret</failure>]]></system-out>' +
        '<system-err>secret</system-err><properties><property name="secret"/></properties></testcase>' +
        '<testcase name="duplicate" private="secret"><failure message="secret">' +
        '<stackTrace>secret</stackTrace></failure></testcase>',
    ),
  );
  assert.deepEqual(codes(report), []);
  assert.deepEqual(
    report.cases.map((c) => c.status),
    ['passed', 'failed'],
  );
  assert.doesNotMatch(JSON.stringify(report), /secret/);
});

test('handles Ant aborted cases, GoogleTest metadata, and Surefire retry results', () => {
  const report = parse(
    '<testsuite tests="6" aborted="1" errors="1" failures="2" skipped="1">' +
      '<testcase name="a"><aborted/></testcase>' +
      '<testcase name="b" status="run" result="completed"><failure/></testcase>' +
      '<testcase name="c" status="notrun" result="suppressed"/>' +
      '<testcase name="d"><flakyError/><flakyFailure/></testcase>' +
      '<testcase name="e"><failure/><rerunError/><rerunFailure/></testcase>' +
      '<testcase name="f"><rerunError/></testcase></testsuite>',
  );
  assert.deepEqual(codes(report), []);
  assert.deepEqual(
    report.cases.map((c) => [c.status, c.retries]),
    [
      ['aborted', 0],
      ['failed', 0],
      ['skipped', 0],
      ['passed', 2],
      ['failed', 2],
      ['error', 1],
    ],
  );
});

test('warns about ambiguous or unknown results without downgrading a known failure', () => {
  const report = parse(
    wrap(
      '<testcase name="a"><privateMarker/></testcase>' +
        '<testcase name="b" result="privateMarker"/>' +
        '<testcase name="c"><failure/><skipped/></testcase>' +
        '<testcase name="d" status="passed"><error/><failure/></testcase>' +
        '<testcase name="e"><failure/><failure/></testcase>',
    ),
  );
  assert.deepEqual(
    report.cases.map((c) => c.status),
    ['unknown', 'unknown', 'failed', 'error', 'failed'],
  );
  assert.deepEqual(codes(report), [
    'unknown-element',
    'unknown-status',
    'ambiguous-status',
    'ambiguous-status',
  ]);
  assert.doesNotMatch(JSON.stringify(report), /privateMarker/);
});

test('does not silently pass direct text or false success flags', () => {
  const report = parse(
    wrap(
      '<testcase name="a">privateText</testcase>' +
        '<testcase name="b"><![CDATA[privateText]]></testcase>' +
        '<testcase name="c" success="false"/>' +
        '<testcase name="d" passed="true"><failure/></testcase>' +
        '<testcase name="e" success="privateText"/>' +
        '<testcase name="f🐚"> \n\t</testcase>',
    ),
  );
  assert.deepEqual(
    report.cases.map((c) => c.status),
    ['unknown', 'unknown', 'failed', 'failed', 'unknown', 'passed'],
  );
  assert.deepEqual(codes(report), [
    'unknown-status',
    'unknown-status',
    'ambiguous-status',
    'unknown-status',
  ]);
  assert.doesNotMatch(JSON.stringify(report), /privateText/);
});

test('reports invalid and inconsistent summaries at the declaring suite, including parent suites', () => {
  const report = parse(
    '<testsuites tests="bad" failures="7">\n' +
      '<testsuite tests="2" errors="3" skipped="4">\n' +
      '<testcase name="a"/>\n</testsuite>\n</testsuites>',
  );
  assert.deepEqual(codes(report), [
    'count-mismatch',
    'count-mismatch',
    'count-mismatch',
    'invalid-count',
    'count-mismatch',
  ]);
  assert.deepEqual(
    report.warnings.map((w) => w.line),
    [2, 2, 2, 1, 1],
  );
  assert.ok(report.warnings.every((w) => w.source === 'one.xml' && w.message));
  assert.doesNotMatch(JSON.stringify(report), /bad/);
});

test('distinguishes missing names, malformed durations, zero seconds, and missing time', () => {
  const report = parse(
    wrap(
      '<testcase/><testcase name="z" time="0"/><testcase name="x" time=".5"/>' +
        ['-1', 'Infinity', 'NaN', '1e500', '0x30', '1ms', '']
          .map((time) => '<testcase name="n" time="' + time + '"/>')
          .join(''),
    ),
  );
  assert.equal(report.cases[0].name, '');
  assert.deepEqual(
    report.cases.map((c) => c.time),
    [null, 0, 0.5, ...Array(7).fill(null)],
  );
  assert.deepEqual(codes(report), ['missing-name', ...Array(7).fill('invalid-time')]);
});

test('flags empty suites and caps warning lists on noisy files', () => {
  assert.deepEqual(codes(parse('<testsuites/>')), ['empty-report']);
  const report = parse(wrap('<testcase/>'.repeat(1005)));
  assert.equal(report.cases.length, 1005);
  assert.equal(report.warnings.length, 1000);
  assert.equal(report.warnings.at(-1).code, 'warnings-truncated');
});

test('rejects non-JUnit input, invalid XML and document types without exposing their content', () => {
  for (const xml of [
    '',
    '<secret/>',
    '<!DOCTYPE testsuite SYSTEM "secret"><testsuite/>',
    '<!DOCTYPE testsuite [<!ENTITY msg "secret">]><testsuite>&msg;</testsuite>',
    '<testsuite><secret></testsuite>',
    '<testsuite/>\n<testsuite/>',
    wrap('<testcase name="\uD800!"/>'),
    '<testsuite>&secret;</testsuite>',
    '<testsuite name="secret" name="again"/>',
    wrap('<testcase><testcase name="secret"/></testcase>'),
    wrap('<testcase><testsuite name="secret"/></testcase>'),
  ]) {
    assert.throws(
      () => parse(xml),
      (err) => {
        assert.doesNotMatch(err.message, /secret|<|>/);
        return true;
      },
    );
  }
  assert.throws(() => parse(null), TypeError);
  assert.throws(() => parse('<!DOCTYPE testsuite><testsuite/>'), /DOCTYPE/);
});

test('applies the depth limit even to discarded subtrees', () => {
  const tree = (depth) =>
    wrap('<system-out>' + '<x>'.repeat(depth) + '</x>'.repeat(depth) + '</system-out>');
  assert.deepEqual(codes(parse(tree(126))), ['empty-report']);
  assert.throws(() => parse(tree(127)), /128/);
});

test('refuses a report beyond the case limit', () => {
  const xml = wrap('<testcase name="x"/>'.repeat(100_001));
  assert.throws(() => parse(xml), /100000/);
});
