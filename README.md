# Caseferry

[Live demo](https://timesoverr.github.io/caseferry/) · [Download the offline kit](https://github.com/timesoverr/caseferry/releases/latest)

**Would a different file order hide a failed test?** Check JUnit XML before your CI viewer merges it.

[简体中文](README.zh-CN.md) · [CI examples](docs/integrations.md) · [Producer checks](docs/compatibility.md) · [How to contribute](CONTRIBUTING.md)

A checkout test passes in Chromium and fails in Firefox. Both reports call it `checkout / applies_discount`. A viewer that keeps the first occurrence shows a pass when Chromium arrives first. Caseferry finds the exact file and line, demonstrates the change when you swap files, and can export one row per result.

![Caseferry showing three failures at risk across three synthetic browser reports](docs/sample.png)

## Try the example offline

If you have the standalone kit, open `caseferry.html` in a modern browser. Everything runs locally in this tab. The CLI in the same kit only needs Node.js 20 or later.

1. Open **applies_discount** in the sample and note which file won.
2. Select **Move first to flip this result**. Firefox moves first. The total number of original failures stays at four, while the number at risk drops from three to one.
3. Export `normalized.xml` and open it again. Expect 18 records, four failures or errors and no duplicate names. Keep the source XML for debugging.

To build both standalone files from source, use Node.js 20+ and npm.

```sh
npm ci
npm run build
node dist/caseferry.cjs --fail-on never examples
```

Open `dist/caseferry.html` without a server. Once built, each file works independently. There are no analytics or API credentials. The sample files are invented, not reports from browser vendors.

## Use it in CI

For GitHub Actions, copy the two files from [action/](action/) into `.github/actions/caseferry/`. After checkout and test execution, run this step on a runner with Node.js 20+ and Bash. The action includes its parser and needs no package install or token.

```yaml
- uses: ./.github/actions/caseferry
  if: always()
  with:
    reports: reports/
    fail-on: order
```

For direct CLI use from a source checkout after `npm ci`, try the following commands.

```sh
# Run after collecting reports from every shard.
node bin/caseferry.js --fail-on order --format markdown reports/
# Preview artifacts without triggering a policy failure. Destination must be new.
node bin/caseferry.js --write review --fail-on never reports/
# Compare using a name-only key, and store the full audit in a new file.
node bin/caseferry.js --key name --format json --output audit.json reports/
```

Input order follows arguments. Directories expand recursively in sorted relative path order for `.xml` files. The CLI deduplicates physical files, skips symlinks during directory walks and rejects explicit symlinks. The browser takes the displayed order. Arrows let you adjust it. Repeated basenames may receive a numeric prefix such as `2/report.xml`.

| `--fail-on` | Exit code 1 when |
| --- | --- |
| `hidden` (default) | A later record failed or errored, or any record is aborted or unknown |
| `order` | Changing file order could flip a visible result between failure and non-failure |
| `collision` | Any duplicate key exists, even when both records passed |
| `failure` | Any source record has a failure or error |
| `warning` | A parser warning exists, including empty reports and count mismatches |
| `never` | Never for a policy violation. Input and output errors still exit 2 |

Exit 0 means the selected policy passed. **Always preserve the test command's own exit code.** A single unique failed test will pass the `hidden` gate. With `--write`, artifacts are created even if the gate exits 1. Use separate paths for raw and generated files. Read the [GitHub Actions and GitLab CI examples](docs/integrations.md) before wiring it up.

## What the simulation means

[GitLab documents duplicate test handling](https://docs.gitlab.com/ci/testing/unit_test_reports/) and [users describe collisions between packages](https://gitlab.com/gitlab-org/gitlab/-/work_items/31975). Different viewers can assign test identities and order files differently. Caseferry offers two explicit models. Neither emulates every viewer or authenticates to a CI service.

- `--key class` (default) compares the exact pair `(classname, name)`. A missing class becomes an empty string. `--key name` ignores the class. Spaces and punctuation count.
- `hidden` counts every failed or errored record after the first match. `masked` counts groups where the first match was neither failed nor errored but a later one was.
- `sensitive` counts keys whose visible failure state can change under **any permutation of whole files**. For each key, only its first occurrence in each file can win. If one of those outcomes differs from the current winner on failure status, moving that file first proves the risk. The JSON field `witness` points to that case by zero-based index. A null value means no reorder can flip that key. The tool never permutes rows within a file.
- `retries` counts Surefire-style retry elements. A lone `flakyFailure` or `flakyError` indicates a recovered attempt. A lone `rerunFailure` or `rerunError` is treated conservatively as failed or errored. An Ant `aborted` outcome stays distinct in the audit.

## Output and limits

`--format` accepts `text`, `markdown` or `json`. The JSON audit retains every parsed case, with source label, one-based XML line, suite, class, name, file, time, outcome, and retry count. The CI summaries cap detail rows. Use JSON for the full list.

`--write DIR` generates two secondary files. `normalized.xml` flattens suites, keeps one row for each parsed case, disambiguates exact names using suffixes such as `[cf-2]`, substitutes a missing class, and converts aborted to skipped and unknown to error. `mapping.json` relates each row to its original metadata. The generated names depend on input order and can change across runs. Prefer stable identifiers in the test runner for long-term history.

Messages, stack traces, properties, logs and attachments are omitted. **Names, suite labels and paths can still contain sensitive information.** Review all exports and console output before sharing. Avoid sending raw XML to public issue trackers.

UTF-8 XML 1.0 only, with a `testsuite` or `testsuites` root. DTDs are rejected. Up to 256 files, each below 30 MB and the batch below 100 MB (decimal). Maximum 100,000 cases, 128 XML levels, 16 million UTF-16 code units of expanded case metadata and 1,000 warnings per file. Large exports may need more memory than their inputs. See [producer checks](docs/compatibility.md) for tested versions and the boundaries of the evidence.

## Development

```sh
npm test
npm run test:reports
npm run build
```

The second command pipes the test runner's own JUnit result through the parser in memory. To run the optional browser checks, install Python Playwright and its Chromium browser, then run `python scripts/browser_check.py`. Set `CASEFERRY_CHANNEL=msedge` to use an installed Edge.

[MIT](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES)
