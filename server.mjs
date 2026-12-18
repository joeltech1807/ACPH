import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from './server/db.mjs';
import { createApiHandler, sendJson } from './server/routes.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
if (existsSync(join(root, '.env')) && typeof process.loadEnvFile === 'function') {
  try { process.loadEnvFile(join(root, '.env')); } catch { /* provider-supplied environment still works */ }
}

const db = await openStore();
const handleApi = createApiHandler(db);

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    return handleApi(req, res, url);
  }

  const dist = join(root, 'dist');
  const requested = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\]|\.\.(?:[/\\]|$))+/, '').replaceAll('\\', '/');
  let filePath = join(dist, requested || 'index.html');
  if (!filePath.startsWith(dist)) return sendJson(res, 404, { error: 'Not found.' });
  if (!existsSync(filePath)) {
    if (requested.startsWith('assets/')) return sendJson(res, 404, { error: 'Build asset not found.' });
    filePath = join(dist, 'index.html');
  }
  if (!existsSync(filePath)) return sendJson(res, 404, { error: 'Build the app with npm run build first.' });
  const contentTypes = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.pdf': 'application/pdf',
    '.mjs': 'text/javascript; charset=utf-8',
    '.wasm': 'application/wasm',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.ico': 'image/x-icon',
  };
  const isHashedAsset = /[.-][A-Za-z0-9_-]{8,}\.(?:js|mjs|css|woff2?|ttf|png|svg|webp)$/i.test(filePath);
  const isServiceWorker = requested === 'sw.js' || /^workbox-.*\.js$/i.test(requested);
  const cacheControl = isHashedAsset
    ? 'public, max-age=31536000, immutable'
    : isServiceWorker || extname(filePath) === '.html'
      ? 'no-cache, no-store, must-revalidate'
      : 'public, max-age=0, must-revalidate';
  const headers = {
    'content-type': contentTypes[extname(filePath)] ?? 'application/octet-stream',
    'cache-control': cacheControl,
    'x-acph-build': process.env.ACPH_BUILD_ID || 'static-dist',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-embedder-policy': 'credentialless',
    'cross-origin-resource-policy': 'same-origin',
  };
  res.writeHead(200, headers);
  res.end(readFileSync(filePath));
});

const port = Number(process.env.API_PORT || process.env.PORT || 4174);
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(port, '0.0.0.0', () => console.log(`ACPH server listening on ${port} (SQLite multi-user RBAC + 100% local browser AI)`));
}
