# Check JUnit reports in CI

These examples run two synthetic tests with the same name. Both pass by default. Set `DEMO_FAIL=1` to fail the second test and see why a viewer that keeps only the first result can be misleading.

| Demo | Cases | Duplicate groups | Hidden failures | Job exit |
| --- | ---: | ---: | ---: | ---: |
| Default | 2 | 1 | 0 | 0 |
| `DEMO_FAIL=1` | 2 | 1 | 1 | 1 |

Copy a reviewed snapshot of Caseferry into `tools/caseferry/` in your repository. Include its source, license, `package.json` and `package-lock.json`. Exclude `.git`, `node_modules` and any local reports. These examples use the vendored CLI directly. They do not assume a published npm package.

The runner needs Node.js 20+ and npm. Installing dependencies may require registry access. For a prefilled npm cache, add `--offline` to the install command. Analysis itself runs locally.

## Shared script

Save this as `ci/check-junit.sh` in the consuming repository. Run it from that repository's root. Both jobs below supply a fresh path. The first `mkdir` stops the script if the path already exists.

```sh
#!/bin/sh
set -eu
work=${1:?supply a new job directory}
mkdir "$work"
mkdir "$work/raw"

cat > "$work/demo.test.cjs" <<'JS'
const test = require('node:test')
test('renders a cart', () => {})
test('renders a cart', () => {
  if (process.env.DEMO_FAIL === '1') throw new Error('Synthetic failure')
})
JS

tests=0
node --test --test-reporter=junit \
  --test-reporter-destination="$work/raw/node.xml" \
  "$work/demo.test.cjs" || tests=$?

audit=0
node tools/caseferry/bin/caseferry.js --key class --fail-on hidden \
  --write "$work/view" "$work/raw" || audit=$?

if [ "$tests" -ne 0 ]; then
  exit "$tests"
fi
exit "$audit"
```

The audit runs even if the tests fail. A failing test command keeps its original exit code. When tests pass, the audit controls job status. To use your own suite, replace the fixture and test command with your runner, direct its JUnit files to `"$work/raw"`, and keep the `|| tests=$?` capture. Collect all shards before auditing to catch duplicates across files.

## GitHub Actions

Save this workflow as `.github/workflows/junit.yml`. It prints the audit to the job log and leaves both reports on the runner.

```yaml
name: Check JUnit
on: [push, pull_request]
permissions:
  contents: read
jobs:
  junit:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: actions/setup-node@v7
        with:
          node-version: 24
          package-manager-cache: false
      - run: npm --prefix tools/caseferry ci --omit=dev --no-audit
      - run: sh ci/check-junit.sh "$RUNNER_TEMP/caseferry-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
```

## GitLab CI

Add this job to `.gitlab-ci.yml`. The [GitLab unit test report documentation](https://docs.gitlab.com/ci/testing/unit_test_reports/) describes duplicate-name handling and explains why the job script needs to signal failure. This example sends only the secondary XML to the test viewer. Review any existing JUnit upload rules before adding it.

```yaml
check-junit:
  image: node:24
  script:
    - npm --prefix tools/caseferry ci --omit=dev --no-audit
    - sh ci/check-junit.sh "caseferry-$CI_JOB_ID"
  artifacts:
    when: always
    expire_in: 1 day
    reports:
      junit: "caseferry-${CI_JOB_ID}/view/normalized.xml"
```

## Choose what to share

- By default, `--key class` groups by `classname` and `name`. Use `--key name` to model a viewer that compares names alone. The default `hidden` policy flags failures after the first result in a group and any aborted or unknown case. Check the prediction against your viewer and actual ingestion order.
- `--write` creates a new directory. Its `normalized.xml` flattens the suites and assigns unique names. It omits original logs and failure details, maps aborted cases to skipped and maps unknown cases to errors. Use `mapping.json` privately to trace the generated cases.
- Keep the raw reports for debugging in a restricted location. Avoid globs that feed both raw and generated XML into the same viewer. Check test names, file paths, mappings and CLI output before exposing any data in CI logs, artifacts or summaries. Use synthetic examples in public issues.
