// Exercise a real test runner without persisting its paths or log output.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { audit } from '../src/index.js';

const tests = readdirSync('test')
  .filter((n) => n.endsWith('.test.js'))
  .sort()
  .map((n) => 'test/' + n);
const run = spawnSync(process.execPath, ['--test', '--test-reporter=junit', ...tests], {
  maxBuffer: 20 * 1024 * 1024,
  encoding: 'utf8',
});
if (run.error) throw run.error;
if (run.status !== 0) {
  process.stderr.write('Test process failed. Run npm test for details.\n');
  process.exit(run.status || 2);
}
const { summary: s } = audit([{ name: 'self.xml', xml: run.stdout }]);
console.log(s);
if (!s.total || s.groups || s.failures || s.warnings || s.aborted || s.unknown) process.exitCode = 1;
