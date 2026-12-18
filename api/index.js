import { openStore } from '../server/db.mjs';
import { createApiHandler } from '../server/routes.mjs';

let cachedHandler = null;

function getHandler() {
  if (!cachedHandler) {
    const dbPath = process.env.ACPH_DB_PATH || (process.env.VERCEL ? '/tmp/acph.sqlite' : undefined);
    const db = openStore(dbPath);
    cachedHandler = createApiHandler(db);
  }
  return cachedHandler;
}

export default async function handler(req, res) {
  const url = new URL(req.url ?? '/', `https://${req.headers.host || 'localhost'}`);
  const rewritten = url.searchParams.get('__p');
  if (rewritten !== null) {
    url.pathname = `/api/${rewritten.replace(/^\/+/, '')}`;
    url.searchParams.delete('__p');
  }
  return getHandler()(req, res, url);
}
