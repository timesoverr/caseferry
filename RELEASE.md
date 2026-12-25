# Caseferry 0.1.0

Check whether merging JUnit XML reports could hide failing tests. Try the bundled three-browser example, move Firefox first, and compare the failures at risk before and after the change.

- Open caseferry.html in a modern browser. No server or account is required.
- Run the standalone CLI with Node.js 20 or later.
- Use the bundled GitHub Action to check reports before the results reach your CI viewer.

The findings model order-dependent behavior. Check your viewer's grouping rules before treating a warning as a lost result. Keep original reports when exporting normalized XML.
