# Contributing to Caseferry

Small examples of how different test runners and CI viewers handle the same XML are especially useful.

## Reproduce a discrepancy

1. Create a tiny synthetic XML file. Keep the original order, nesting and duplicate names, but invent all values. Never submit private reports, real stack traces, local paths or credentials.
2. Include the report producer, viewer, versions and case identity setting. If several files are involved, list them in input order.
3. Describe which cases should appear, which appeared instead and the exit code if relevant. Distinguish a result observed in a viewer from a prediction based on its documentation.

## Run locally

Use Node.js 20 or later and npm from the repository root.

```sh
npm ci
npm test
npm run build
```

Open `dist/caseferry.html` from disk. For UI changes, try the synthetic example with the browser offline and check the equivalent CLI output. For changes to case identity, try both `--key class` and `--key name`.

After editing the CLI, parser, analysis code or bundled notices, run `npm run action:sync`. CI rebuilds the committed composite action and checks it against source with `npm run build -- --check-action`. Do not edit the generated file by hand.

## Send a change

Keep the patch focused. Pair parser and policy fixes with a small regression test. When changing an export, check that the source XML stays intact and that the output preserves enough information to trace each case. Document any intentional loss of detail. Include the checks you ran and any platforms you could not verify.
