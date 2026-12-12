import { mkdir, cp, rm, readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
const files = [
  'index.html',
  'confidentialite.html',
  'conditions.html',
  'informations.css',
  'start.js',
  'resident-app.js',
  'profile-cache.js',
  'loading-ui.js',
  'lazy-trails.js',
  'post-expiry.js',
  'trips.js',
  'messages-ui.js',
  'feedback-ui.js',
  'search.js',
  'html.js',
  'push-ui.js',
  'notification-links.js',
  'resident.css',
  'icons.js',
  'api-client.js',
  'auth.js',
  'auth-ui.js',
  'photos.js',
  'gpx.js',
  'trail-location.js',
  'trail-map.js',
  'trail-offline.js',
  'trail-offline-ui.js',
  'polygon-editor.js',
  'hunting-state.js',
  'hunting-ui.js',
  'trail-api.js',
  'trails-ui.js',
  'art.js',
  'category-art.js',
  'style.css',
  'manifest.webmanifest',
  'assets',
  'vendor',
];
// Source folders are flattened deliberately to preserve published URLs and SW scope.
function sourcePath(file) {
  if (['assets', 'vendor', 'manifest.webmanifest'].includes(file)) return `public/${file}`;
  if (file.endsWith('.html')) return `src/pages/${file}`;
  if (file.endsWith('.css')) return `src/styles/${file}`;
  return `src/${file}`;
}
await rm('dist', { recursive: true, force: true });
await mkdir('dist');
for (const file of files) await cp(sourcePath(file), `dist/${file}`, { recursive: true });
await build({
  entryPoints: ['src/auth.js'],
  outfile: 'dist/auth.js',
  bundle: true,
  minify: true,
  external: ['./api-client.js'],
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
});
const hash = createHash('sha256');
async function hashFile(file, publishedPath) {
  hash.update(publishedPath);
  hash.update(await readFile(file));
}
for (const file of [...files, 'sw.js', 'package-lock.json']) {
  if (['assets', 'vendor'].includes(file)) {
    for (const entry of (await readdir(sourcePath(file), { recursive: true, withFileTypes: true }))
      .filter((e) => e.isFile())
      .map((e) => `${e.parentPath}/${e.name}`)
      .sort())
      await hashFile(entry, entry.replace(/^public\//, ''));
  } else await hashFile(file === 'package-lock.json' ? file : sourcePath(file), file);
}
const sw = (await readFile('src/sw.js', 'utf8')).replace(
  'premeyzel-static-v1',
  `premeyzel-static-${hash.digest('hex').slice(0, 12)}`,
);
await writeFile('dist/sw.js', sw);
await writeFile('dist/.nojekyll', '');
console.log('Production app built in dist/');
