import { openStore } from '../server/db.mjs';
import { createApiHandler } from '../server/routes.mjs';

let initPromise = null;

function getHandler() {
  if (!initPromise) {
    const dbPath = process.env.ACPH_DB_PATH || (process.env.VERCEL ? '/tmp/acph.sqlite' : undefined);
    initPromise = openStore(dbPath).then((db) => createApiHandler(db)).catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

export default async function handler(req, res) {
  const url = new URL(req.url ?? '/', `https://${req.headers.host || 'localhost'}`);
  const rewritten = url.searchParams.get('__p');
  if (rewritten !== null) {
    url.pathname = `/api/${rewritten.replace(/^\/+/, '')}`;
    url.searchParams.delete('__p');
  }
  const handleApi = await getHandler();
  return handleApi(req, res, url);
}
