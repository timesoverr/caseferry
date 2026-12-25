# JUnit producer checks

We generated reports with **Node.js 24.19.0** (`node --test --test-reporter=junit`) and **pytest 9.0.2** (Python 3.14.6, xUnit 2) on Windows. These are synthetic tests run by both tools. Caseferry then read the XML locally. The check simulates a viewer that keeps the first result for each key. We did not send these reports to a hosted CI service.

## Results

The Node suite passed one test and skipped one. The first pytest run passed a single test. The second pytest run produced one assertion failure, one pass, one skip and one fixture setup error. The script checks individual statuses as well as the totals below.

| Inputs in order | Key | Records | Failures + errors | Duplicate groups | Hidden failures | Masked keys |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Node | class | 2 | 0 | 0 | 0 | 0 |
| Second pytest run | class | 4 | 2 | 0 | 0 | 0 |
| Node followed by second pytest run | class | 6 | 2 | 0 | 0 | 0 |
| Same two files | name | 6 | 2 | 1 | 1 | 1 |
| First then second pytest run | class | 5 | 2 | 1 | 1 | 1 |
| Second then first pytest run | class | 5 | 2 | 1 | 0 | 0 |
| First then second pytest run, projected and read back | class | 5 | 2 | 0 | 0 | 0 |

**Why order matters.** The two pytest runs share a test called `test_cart`. A viewer keeping the first record shows a pass when the good run comes first. Reverse the order and the same viewer shows the failure. The separate setup error stays visible either way.

**Why identity matters.** Node also emitted `test_cart`, with a different `classname`. The default key includes that class. A name-only viewer combines the two results and can hide the Python failure.

**What the projection preserves.** Re-reading the projected XML reproduced all five statuses in order, including the failure and the setup error. Unique names remove these collisions. Keep the original files for diagnostic messages.

## Reproduce

Start in a clean source checkout with the versions above, npm and Python's `venv` module. Install dependencies and create a local virtual environment. Use `python3` instead of `python` if needed.

```sh
npm ci
python -m venv .lab/venv
```

On Windows, run `.lab/venv/Scripts/python.exe -m pip install pytest==9.0.2`. On Linux or macOS, run `.lab/venv/bin/python -m pip install pytest==9.0.2`.

Save the following as `.lab/check.mjs` and run `node .lab/check.mjs` from the repository root. The script expects the second pytest process to exit with code 1. It creates a fresh `.lab/producer-check` directory and stops if that name is already in use. Keep this directory private. Test runners can embed local paths and hostnames even in reports from invented tests.

```js
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'
import { audit, project } from '../src/index.js'

const cwd = '.lab/producer-check'
const py = resolve('.lab/venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
mkdirSync(cwd)
const save = (file, text) => writeFileSync(cwd + '/' + file, text)
const load = name => ({ name, xml: readFileSync(cwd + '/' + name, 'utf8') })

save('cart.test.cjs', `const test = require('node:test')
test('test_cart', () => {})
test.skip('test_offline', () => {})
`)
save('pytest.ini', '[pytest]\njunit_family = xunit2\n')
save('test_cart.py', `import os, pytest
def test_cart():
    assert os.getenv("CART") == "ready"
def test_total():
    assert 2 + 2 == 4
def test_stock():
    pytest.skip("synthetic")
@pytest.fixture
def service():
    raise RuntimeError("synthetic setup error")
def test_service(service):
    pass
`)

function run(cmd, args, code, cart) {
  const child = spawnSync(cmd, args, { cwd, env: { ...process.env, CART: cart } })
  if (child.error) throw child.error
  assert.equal(child.status, code, String(child.stderr) + String(child.stdout))
}
run('node', ['--test', '--test-reporter=junit', '--test-reporter-destination=node.xml',
  'cart.test.cjs'], 0, 'ready')
const args = ['-I', '-B', '-m', 'pytest', '-q', '-p', 'no:cacheprovider']
run(py, [...args, 'test_cart.py::test_cart', '--junitxml=first.xml'], 0, 'ready')
run(py, [...args, 'test_cart.py', '--junitxml=second.xml'], 1, 'empty')

const a = load('node.xml'), b = load('first.xml'), c = load('second.xml')
function check(files, key, expected) {
  const report = audit(files, { key })
  const s = report.summary
  const actual = [s.total, s.failures, s.groups, s.hidden, s.masked]
  console.log(files.map(f => f.name).join(' + '), key, actual.join(' '))
  assert.deepEqual(actual, expected)
  return report
}
const node = check([a], 'class', [2, 0, 0, 0, 0])
assert.deepEqual(node.cases.map(c => c.status), ['passed', 'skipped'])
const pytest = check([c], 'class', [4, 2, 0, 0, 0])
assert.deepEqual(pytest.cases.map(c => c.status), ['failed', 'passed', 'skipped', 'error'])
check([a, c], 'class', [6, 2, 0, 0, 0])
check([a, c], 'name', [6, 2, 1, 1, 1])
const merged = check([b, c], 'class', [5, 2, 1, 1, 1])
check([c, b], 'class', [5, 2, 1, 0, 0])
save('normalized.xml', project(merged).xml)
const after = check([load('normalized.xml')], 'class', [5, 2, 0, 0, 0])
assert.deepEqual(after.cases.map(c => c.status), merged.cases.map(c => c.status))
```
