import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createMongoStore } from './db/mongo.mjs';
import * as calc from './public/calc.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 4173;
const HOST = process.env.LISTEN_HOST || '127.0.0.1';
const MAX_BODY_BYTES = 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization',
};

function getPublicFirebaseConfig() {
  const apiKey = process.env.FIREBASE_API_KEY || '';
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || '';
  const authDomain =
    process.env.FIREBASE_AUTH_DOMAIN || (projectId ? `${projectId}.firebaseapp.com` : '');
  const appId = process.env.FIREBASE_APP_ID || '';

  if (!apiKey || !projectId) return null;
  return {
    apiKey,
    authDomain,
    projectId,
    ...(appId ? { appId } : {}),
  };
}

function extractBearerToken(req) {
  const header = String(req.headers.authorization || '').trim();
  const m = header.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : '';
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...CORS_HEADERS,
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let aborted = false;

    req.on('data', (chunk) => {
      if (aborted) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        aborted = true;
        const err = new Error('Payload demasiado grande');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (aborted) return;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('JSON invalido');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', (err) => {
      if (!aborted) reject(err);
    });
  });
}

function fallbackNormalizeTournament(body = {}) {
  const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    name: String(body.name || 'Torneo sin nombre').trim(),
    playedAt: String(body.playedAt || new Date().toISOString().slice(0, 10)).slice(0, 10),
    format: String(body.format || 'modern').trim().toLowerCase(),
    eventType: String(body.eventType || 'fnm').trim().toLowerCase(),
    currency: String(body.currency || 'eur').trim().toLowerCase(),
    players: num(body.players, 0),
    totalRevenue: num(body.totalRevenue, 0),
    totalCost: num(body.totalCost, 0),
    netProfit: num(body.netProfit, 0),
    savings: num(body.savings, 0),
    deadStockCost: num(body.deadStockCost, 0),
    notes: String(body.notes || '').trim(),
    tags: Array.isArray(body.tags) ? body.tags.map((t) => String(t).trim()).filter(Boolean) : [],
  };
}

function serveStatic(reqPath, res) {
  const safeRel = path
    .normalize(reqPath === '/' ? '/index.html' : reqPath)
    .replace(/^(\.\.(\/|\\|$))+/, '');
  const filePath = path.join(PUBLIC_DIR, safeRel);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

export async function createAppServer({
  mongoUri,
  dbName,
  backend = process.env.STORE_BACKEND || 'mongo',
  connectOnCreate = true,
} = {}) {
  const useFirestore = String(backend).toLowerCase() === 'firestore';
  let store;
  if (useFirestore) {
    const { createFirestoreStore } = await import('./db/firestore.mjs');
    store = createFirestoreStore({
      projectId: process.env.GOOGLE_CLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID,
    });
  } else {
    store = createMongoStore({ uri: mongoUri, dbName });
  }
  const authRequired = useFirestore;
  if (connectOnCreate) {
    await store.connectMongo();
  }

  async function requireUser(req, res) {
    if (!authRequired) return { uid: 'local' };
    const token = extractBearerToken(req);
    if (!token) {
      sendJson(res, 401, { ok: false, error: 'Inicia sesión para continuar' });
      return null;
    }
    try {
      const decoded = await store.verifyIdToken(token);
      return {
        uid: decoded.uid,
        email: decoded.email || '',
        displayName: decoded.name || '',
      };
    } catch {
      sendJson(res, 401, { ok: false, error: 'Sesión inválida o caducada' });
      return null;
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;

      if (pathname.startsWith('/api/')) {
        if (req.method === 'OPTIONS') {
          res.writeHead(204, CORS_HEADERS);
          res.end();
          return;
        }

        if (req.method === 'GET' && pathname === '/api/health') {
          const connected = store.isConnected();
          sendJson(res, 200, {
            ok: true,
            mongo: !useFirestore && connected,
            firestore: useFirestore && connected,
            backend: useFirestore ? 'firestore' : 'mongo',
            authRequired,
            mode: connected ? (useFirestore ? 'firestore' : 'mongo') : 'static-fallback',
            dbName: store.getDbName(),
          });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/config') {
          sendJson(res, 200, {
            ok: true,
            backend: useFirestore ? 'firestore' : 'mongo',
            authRequired,
            firebase: getPublicFirebaseConfig(),
          });
          return;
        }

        if (pathname === '/api/profile') {
          if (!useFirestore) {
            sendJson(res, 404, { ok: false, error: 'Perfil solo disponible con Firestore' });
            return;
          }
          if (!store.isConnected()) {
            sendJson(res, 503, { ok: false, error: 'Firestore no disponible' });
            return;
          }
          const user = await requireUser(req, res);
          if (!user) return;
          if (req.method === 'GET') {
            const profile = await store.getUserProfile(user.uid);
            sendJson(res, 200, { ok: true, profile });
            return;
          }
          if (req.method === 'PUT') {
            let body;
            try {
              body = await readJsonBody(req);
            } catch (err) {
              sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
              return;
            }
            const profile = await store.upsertUserProfile(user.uid, {
              displayName: user.displayName || body.displayName,
              email: user.email || body.email,
              preferences: body.preferences,
            });
            sendJson(res, 200, { ok: true, profile });
            return;
          }
        }

        const unavailableMsg = useFirestore ? 'Firestore no disponible' : 'MongoDB no disponible';

        if (req.method === 'GET' && pathname === '/api/tournaments') {
          if (!store.isConnected()) {
            sendJson(res, 503, { ok: false, error: unavailableMsg });
            return;
          }
          const user = await requireUser(req, res);
          if (!user) return;
          const items = await store.listTournaments(
            {
              format: url.searchParams.get('format') || undefined,
              eventType: url.searchParams.get('eventType') || undefined,
              currency: url.searchParams.get('currency') || undefined,
              from: url.searchParams.get('from') || undefined,
              to: url.searchParams.get('to') || undefined,
              q: url.searchParams.get('q') || undefined,
              limit: url.searchParams.get('limit') || 200,
            },
            { uid: user.uid }
          );
          sendJson(res, 200, { ok: true, source: useFirestore ? 'firestore' : 'mongo', items });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/tournaments') {
          if (!store.isConnected()) {
            sendJson(res, 503, { ok: false, error: unavailableMsg });
            return;
          }
          const user = await requireUser(req, res);
          if (!user) return;
          let body;
          try {
            body = await readJsonBody(req);
          } catch (err) {
            sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
            return;
          }
          const record =
            typeof calc.buildTournamentRecord === 'function'
              ? calc.buildTournamentRecord(body)
              : fallbackNormalizeTournament(body);
          const item = await store.insertTournament(record, { uid: user.uid });
          sendJson(res, 201, { ok: true, item });
          return;
        }

        const deleteMatch = pathname.match(/^\/api\/tournaments\/([^/]+)$/);
        if (req.method === 'DELETE' && deleteMatch) {
          if (!store.isConnected()) {
            sendJson(res, 503, { ok: false, error: unavailableMsg });
            return;
          }
          const user = await requireUser(req, res);
          if (!user) return;
          const id = decodeURIComponent(deleteMatch[1]);
          const deleted = await store.deleteTournament(id, { uid: user.uid });
          if (!deleted) {
            sendJson(res, 404, { ok: false, error: 'Torneo no encontrado' });
            return;
          }
          sendJson(res, 200, { ok: true });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/insights') {
          if (!store.isConnected()) {
            sendJson(res, 503, { ok: false, error: unavailableMsg });
            return;
          }
          const user = await requireUser(req, res);
          if (!user) return;
          const currency = url.searchParams.get('currency') || 'eur';
          const format = url.searchParams.get('format') || undefined;
          const from = url.searchParams.get('from') || undefined;
          const to = url.searchParams.get('to') || undefined;

          const [items, mongoAggregation] = await Promise.all([
            store.listTournaments({ format, from, to, limit: 500 }, { uid: user.uid }),
            store.aggregateMongoSummary({ currency, format, from, to }, { uid: user.uid }),
          ]);

          const insights =
            typeof calc.calcTemporalInsights === 'function'
              ? calc.calcTemporalInsights(items, currency)
              : null;

          sendJson(res, 200, { ok: true, mongoAggregation, insights });
          return;
        }

        sendJson(res, 404, { ok: false, error: 'Endpoint no encontrado' });
        return;
      }

      if (req.method === 'GET') {
        serveStatic(decodeURIComponent(pathname), res);
        return;
      }

      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method not allowed');
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'Error interno' });
    }
  });

  async function close() {
    await new Promise((resolve) => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
    });
    await store.closeMongo();
  }

  return { server, store, close };
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const { server, store, close } = await createAppServer();
  server.listen(PORT, HOST, () => {
    const label = store.backend === 'firestore' ? 'firestore' : 'mongo';
    const mode = store.isConnected() ? `${label} (${store.getDbName()})` : 'static-fallback';
    console.log(`MTG Tournament Calculator listening on http://${HOST}:${PORT} [${mode}]`);
  });

  const shutdown = async () => {
    await close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
