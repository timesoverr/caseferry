import { build } from 'esbuild';
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const examples = readdirSync('examples')
  .filter((n) => n.endsWith('.xml'))
  .sort()
  .map((name) => ({
    name,
    xml: read('examples/' + name),
  }));
const bundle = async (entry, define = {}) =>
  (
    await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: 'iife',
      target: 'es2022',
      minify: true,
      charset: 'utf8',
      define,
      legalComments: 'none',
    })
  ).outputFiles[0].text;
const worker = await bundle('web/worker.js');
const js = await bundle('web/app.js', {
  EXAMPLES: JSON.stringify(examples),
  WORKER: JSON.stringify(worker),
});
const html = read('web/index.html')
  .replace('/* CSS */', () => read('web/style.css'))
  .replace('/* SCRIPT */', () => js.replace(/<\/script/gi, '<\\/script'))
  .replace(
    '<!-- notices -->',
    () => '<!--\n' + (read('LICENSE') + '\n' + read('THIRD_PARTY_NOTICES')).replace(/--/g, '- -') + '\n-->',
  );
mkdirSync('dist', { recursive: true });
writeFileSync('dist/caseferry.html', html);
console.log('dist/caseferry.html (' + Buffer.byteLength(html) + ' bytes)');
await build({
  entryPoints: ['bin/caseferry.js'],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  outfile: 'dist/caseferry.cjs',
  charset: 'utf8',
  legalComments: 'none',
  footer: { js: '/*\n' + read('LICENSE') + '\n' + read('THIRD_PARTY_NOTICES') + '\n*/' },
});
const cli = read('dist/caseferry.cjs');
if (process.argv.includes('--sync-action')) {
  writeFileSync('action/caseferry.cjs', cli);
}
if (process.argv.includes('--check-action') && cli !== read('action/caseferry.cjs')) {
  throw new Error('Action bundle is stale. Run npm run action:sync and commit the updated bundle.');
}
