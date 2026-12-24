// Build a single HTML for USB and local-file demos. This intentionally supports
// only the named imports/exports of the browser modules listed below.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { Script } from 'node:vm';

const read = file => readFile(new URL('../public/' + file, import.meta.url), 'utf8');
const body = source => source
  .replace(/^import\s*\{[^}]+\}\s*from\s*['"][^'"]+['"];?\s*/gm, '')
  .replace(/^export\s+/gm, '');

export async function buildOffline(includeLocal = false) {
  const [html, css, ...modules] = await Promise.all([
    'index.html', 'ui/style.css', 'core/routing.js', 'core/theme.js',
    'core/intent.js', 'core/discover.js', 'core/query.js', 'ui/explorer.js', 'data/walks.js', 'ui/catalog.js', 'ui/drafts.js', 'ui/seasons.js',
    'ui/mapkit.js', 'ui/places.js', 'ui/poster.js', 'ui/app.js',
  ].map(read));
  // The A corpus is never bundled by default. Use --local only for a private,
  // non-distributed copy. Keep local identifiers in their own function scope.
  const library = includeLocal
    ? body(await read('data/local.js')) + '\nreturn {sites, historical, snapshot};'
    : 'return null;';
  const code = modules.map(body).join('\n')
    .replace(/async function loadLibrary\(\) \{[\s\S]*?^\}/m,
      () => 'async function loadLibrary(){\n' + library + '\n}');
  if (code.includes("import('../data/local.js')")) throw Error('未替换本机点位加载器。');
  const script = "'use strict';\n(() => {\n" + code + "\n})();";
  new Script(script);
  const bundled = html
    .replace(/<link rel="stylesheet" href="\.\/ui\/style.css"\s*\/?>/, () => '<style>' + css + '</style>')
    .replace(/<script type="module" src="\.\/ui\/app.js"><\/script>/,
      () => '<script>' + script.replace(/<\/script/gi, '<\\/script') + '</script>');
  if (!bundled.includes('<style>') || !bundled.includes("<script>'use strict'")) {
    throw Error('请检查 HTML 入口及资源路径。');
  }
  return bundled;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const local = process.argv.includes('--local');
  const dir = new URL('../dist/', import.meta.url);
  await mkdir(dir, {recursive: true});
  const output = new URL(local ? '四季漫步-本机版.html' : '四季漫步.html', dir);
  await writeFile(output, await buildOffline(local), 'utf8');
  console.log(fileURLToPath(output));
}
