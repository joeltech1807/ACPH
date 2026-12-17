import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
if (existsSync(join(root, '.env')) && typeof process.loadEnvFile === 'function') {
  try { process.loadEnvFile(join(root, '.env')); } catch { /* provider-supplied environment still works */ }
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === '/api/health') {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed.' });
    return sendJson(res, 200, {
      ready: true,
      mode: 'local-browser-ai',
      externalAiDisabled: true,
    });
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
  const contentTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.pdf': 'application/pdf', '.mjs': 'text/javascript; charset=utf-8' };
  const isHashedAsset = /[.-][A-Za-z0-9_-]{8,}\.(?:js|mjs|css|woff2?|ttf|png|svg|webp)$/i.test(filePath);
  const isServiceWorker = requested === 'sw.js' || /^workbox-.*\.js$/i.test(requested);
  const cacheControl = isHashedAsset ? 'public, max-age=31536000, immutable' : isServiceWorker || extname(filePath) === '.html' ? 'no-cache, no-store, must-revalidate' : 'public, max-age=0, must-revalidate';
  const headers = { 'content-type': contentTypes[extname(filePath)] ?? 'application/octet-stream', 'cache-control': cacheControl, 'x-acph-build': process.env.ACPH_BUILD_ID || 'static-dist' };
  if (extname(filePath) === '.html' || extname(filePath) === '.js' || extname(filePath) === '.mjs') {
    headers['cross-origin-opener-policy'] = 'same-origin';
    headers['cross-origin-embedder-policy'] = 'credentialless';
  }
  res.writeHead(200, headers);
  res.end(readFileSync(filePath));
});

const port = Number(process.env.API_PORT || process.env.PORT || 4174);
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(port, '0.0.0.0', () => console.log(`ACPH static server listening on ${port} (100% local browser AI, zero external AI APIs)`));
}
