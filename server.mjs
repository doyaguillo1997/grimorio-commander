import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createMongoStore } from './db/mongo.mjs';
import * as calc from './public/calc.mjs';
import { SALT_SCORES_SNAPSHOT } from './public/salt-scores.mjs';
import {
  META_STAPLES_SNAPSHOT,
  MTGTOP8_FORMATS,
  extractMtgTop8MetaId,
  parseMtgTop8TopCardsHtml,
} from './public/meta-staples.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT) || 4173;
const HOST = process.env.LISTEN_HOST || '127.0.0.1';
const MAX_BODY_BYTES = 64 * 1024;
const MAX_PRIZES_ITEMS = 100;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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

const CSP_VALUE = [
  "default-src 'self'",
  "script-src 'self' https://www.gstatic.com https://apis.google.com",
  "connect-src 'self' https://api.scryfall.com https://cards.scryfall.io https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com",
  "img-src 'self' data: blob: https://cards.scryfall.io https://*.googleusercontent.com",
  "style-src 'self' 'unsafe-inline'",
  'frame-src https://*.firebaseapp.com https://accounts.google.com',
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

const SALT_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const saltCache = { items: null, expiresAt: 0 };

async function getSaltScores() {
  if (saltCache.items && Date.now() < saltCache.expiresAt) {
    return saltCache.items;
  }
  const merged = new Map();
  for (const [name, score] of SALT_SCORES_SNAPSHOT) {
    merged.set(String(name).trim().toLowerCase(), [name, score]);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3500);
  try {
    const resp = await fetch('https://json.edhrec.com/pages/top/salt.json', {
      signal: ctrl.signal,
      headers: { Accept: 'application/json' },
    });
    if (resp.ok) {
      const json = await resp.json();
      const lists = json?.container?.json_dict?.cardlists || [];
      for (const list of lists) {
        for (const cv of list?.cardviews || []) {
          const name = String(cv?.name || '').trim();
          const score = Number(cv?.salt);
          if (!name || !Number.isFinite(score)) continue;
          const key = name.toLowerCase();
          merged.set(key, [name, Math.round(score * 100) / 100]);
        }
      }
      const items = Array.from(merged.values()).sort((a, b) => b[1] - a[1]);
      saltCache.items = items;
      saltCache.expiresAt = Date.now() + SALT_CACHE_TTL_MS;
      return items;
    }
  } catch {
    // Fallback cleanly to built-in EDHREC snapshot
  } finally {
    clearTimeout(timer);
  }
  return SALT_SCORES_SNAPSHOT;
}

const META_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const META_FALLBACK_TTL_MS = 15 * 60 * 1000;
const META_ID_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const metaStaplesCache = new Map();
const mtgTop8MetaIdCache = { ids: null, expiresAt: 0 };
const win1252Decoder = new TextDecoder('windows-1252');

async function getMtgTop8MetaId(formatCode, fallbackId) {
  if (mtgTop8MetaIdCache.ids && Date.now() < mtgTop8MetaIdCache.expiresAt) {
    return mtgTop8MetaIdCache.ids[formatCode] || fallbackId;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3500);
  try {
    const resp = await fetch('https://www.mtgtop8.com/topcards', {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    if (resp.ok) {
      const html = win1252Decoder.decode(await resp.arrayBuffer());
      const ids = {};
      for (const cfg of Object.values(MTGTOP8_FORMATS)) {
        const found = extractMtgTop8MetaId(html, cfg.code);
        if (found) ids[cfg.code] = found;
      }
      mtgTop8MetaIdCache.ids = ids;
      mtgTop8MetaIdCache.expiresAt = Date.now() + META_ID_CACHE_TTL_MS;
      return ids[formatCode] || fallbackId;
    }
  } catch {
    // Fallback cleanly to default MTGTop8 meta ID
  } finally {
    clearTimeout(timer);
  }
  return fallbackId;
}

export async function getMetaStaples(format) {
  const fmt = String(format || '').trim().toLowerCase();
  const cfg = MTGTOP8_FORMATS[fmt];
  if (!cfg) return null;

  const cached = metaStaplesCache.get(fmt);
  if (cached && Date.now() < cached.expiresAt) {
    return { format: fmt, source: cached.source, items: cached.items };
  }

  try {
    const metaId = await getMtgTop8MetaId(cfg.code, cfg.defaultMetaId);
    const pages = [1, 2, 3, 4];
    const htmlPages = await Promise.all(
      pages.map(async (page) => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 4500);
        try {
          const body = new URLSearchParams({
            data: '1',
            format: cfg.code,
            [`metagame_sel[${cfg.code}]`]: metaId,
            maindeck: 'MD',
            lands: '1',
            current_page: String(page),
          });
          const resp = await fetch('https://www.mtgtop8.com/topcards', {
            method: 'POST',
            signal: ctrl.signal,
            headers: {
              'User-Agent': 'Mozilla/5.0',
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body,
          });
          if (!resp.ok) return '';
          return win1252Decoder.decode(await resp.arrayBuffer());
        } catch {
          return '';
        } finally {
          clearTimeout(timer);
        }
      })
    );

    const byName = new Map();
    for (const html of htmlPages) {
      for (const [name, metaPct, avgCopies] of parseMtgTop8TopCardsHtml(html)) {
        const key = name.toLowerCase();
        const prev = byName.get(key);
        if (!prev || metaPct > prev[1]) {
          byName.set(key, [name, metaPct, avgCopies]);
        }
      }
    }
    const items = Array.from(byName.values()).sort((a, b) => b[1] - a[1]);
    if (items.length >= 10) {
      metaStaplesCache.set(fmt, {
        items,
        source: 'mtgtop8',
        expiresAt: Date.now() + META_CACHE_TTL_MS,
      });
      return { format: fmt, source: 'mtgtop8', items };
    }
  } catch {
    // Fallback cleanly to built-in snapshot
  }

  const fallbackItems = META_STAPLES_SNAPSHOT[fmt] || [];
  metaStaplesCache.set(fmt, {
    items: fallbackItems,
    source: 'snapshot',
    expiresAt: Date.now() + META_FALLBACK_TTL_MS,
  });
  return { format: fmt, source: 'snapshot', items: fallbackItems };
}

function buildSecurityHeaders(req, { isApi = false } = {}) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': CSP_VALUE,
  };
  if (
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env.NODE_ENV === 'production'
  ) {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  if (isApi) {
    headers['Cache-Control'] = 'no-store';
  }
  return headers;
}

function getAllowedOrigins({ useFirestore }) {
  const configured = String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const origins = new Set(configured);
  if (!useFirestore) {
    origins.add('http://127.0.0.1:4173');
    origins.add('http://localhost:4173');
    origins.add('app://localhost');
  }
  return origins;
}

function buildCorsHeaders(req, allowedOrigins) {
  const origin = String(req.headers.origin || '').trim();
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization',
  };
  if (!origin) return headers;

  const host = String(req.headers.host || '').trim();
  const sameOriginHttps = host ? `https://${host}` : '';
  const sameOriginHttp = host ? `http://${host}` : '';
  if (
    allowedOrigins.has(origin) ||
    (sameOriginHttps && origin === sameOriginHttps) ||
    (sameOriginHttp && origin === sameOriginHttp)
  ) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers.Vary = 'Origin';
  }
  return headers;
}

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

function getClientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').trim();
  if (fwd) {
    const parts = fwd.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return String(req.socket?.remoteAddress || 'unknown');
}

function createRateLimiter({ max = 120, windowMs = 60_000 } = {}) {
  const buckets = new Map();
  let lastPrune = Date.now();

  return function check(ip) {
    const now = Date.now();
    if (now - lastPrune > windowMs) {
      for (const [k, v] of buckets.entries()) {
        if (now >= v.resetAt) buckets.delete(k);
      }
      lastPrune = now;
    }

    let bucket = buckets.get(ip);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(ip, bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      return { allowed: false, retryAfterSec };
    }
    return { allowed: true, retryAfterSec: 0 };
  };
}

function sendJson(req, res, status, payload, { corsHeaders = {}, extraHeaders = {} } = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...buildSecurityHeaders(req, { isApi: true }),
    ...corsHeaders,
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function isJsonContentType(req) {
  const ct = String(req.headers['content-type'] || '').toLowerCase();
  return ct.includes('application/json');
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
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const err = new Error('El cuerpo JSON debe ser un objeto');
          err.statusCode = 400;
          reject(err);
          return;
        }
        resolve(parsed);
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

function sanitizeHttpsUrl(val) {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

function sanitizeTournamentPayload(body = {}) {
  const copy = { ...body };
  delete copy.uid;
  delete copy._id;
  delete copy.id;

  const today = new Date().toISOString().slice(0, 10);
  const rawDate = String(copy.playedAt || '').slice(0, 10);
  copy.playedAt = ISO_DATE_RE.test(rawDate) ? rawDate : today;
  copy.name = String(copy.name || 'Torneo sin nombre').trim().slice(0, 120);
  copy.notes = String(copy.notes || '').trim().slice(0, 500);

  if (Array.isArray(copy.tags)) {
    copy.tags = copy.tags
      .map((t) => String(t).trim().slice(0, 32))
      .filter(Boolean)
      .slice(0, 15);
  } else if (typeof copy.tags === 'string') {
    copy.tags = copy.tags
      .split(',')
      .map((t) => t.trim().slice(0, 32))
      .filter(Boolean)
      .slice(0, 15);
  } else {
    copy.tags = [];
  }

  if (copy.config && typeof copy.config === 'object' && Array.isArray(copy.config.prizes)) {
    copy.config = {
      ...copy.config,
      prizes: copy.config.prizes.slice(0, MAX_PRIZES_ITEMS).map((p) => {
        if (!p || typeof p !== 'object') return p;
        const cleanPrize = { ...p };
        if ('imageSmall' in cleanPrize) cleanPrize.imageSmall = sanitizeHttpsUrl(cleanPrize.imageSmall);
        if ('imageUrl' in cleanPrize) cleanPrize.imageUrl = sanitizeHttpsUrl(cleanPrize.imageUrl);
        if ('printsSearchUri' in cleanPrize) {
          cleanPrize.printsSearchUri = sanitizeHttpsUrl(cleanPrize.printsSearchUri);
        }
        return cleanPrize;
      }),
    };
  }

  return copy;
}

function fallbackNormalizeTournament(body = {}) {
  const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    name: String(body.name || 'Torneo sin nombre').trim().slice(0, 120),
    playedAt: ISO_DATE_RE.test(String(body.playedAt || '').slice(0, 10))
      ? String(body.playedAt).slice(0, 10)
      : new Date().toISOString().slice(0, 10),
    format: String(body.format || 'commander').trim().toLowerCase(),
    eventType: String(body.eventType || 'weekly').trim().toLowerCase(),
    currency: String(body.currency || 'eur').trim().toLowerCase(),
    players: num(body.players, 0),
    totalRevenue: num(body.totalRevenue, 0),
    totalCost: num(body.totalCost, 0),
    netProfit: num(body.netProfit, 0),
    savings: num(body.savings, 0),
    deadStockCost: num(body.deadStockCost, 0),
    notes: String(body.notes || '').trim().slice(0, 500),
    tags: Array.isArray(body.tags)
      ? body.tags.map((t) => String(t).trim().slice(0, 32)).filter(Boolean).slice(0, 15)
      : [],
  };
}

function serveStatic(req, reqPath, res) {
  const rawPath = reqPath === '/' ? '/index.html' : reqPath;
  const normalized = path.posix.normalize(rawPath);
  const segments = normalized.split('/').filter(Boolean);
  if (segments.some((seg) => seg.startsWith('.') || seg === '..')) {
    res.writeHead(403, {
      'Content-Type': 'text/plain; charset=utf-8',
      ...buildSecurityHeaders(req),
    });
    res.end('Forbidden');
    return;
  }

  const filePath = path.resolve(PUBLIC_DIR, `.${normalized}`);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, {
      'Content-Type': 'text/plain; charset=utf-8',
      ...buildSecurityHeaders(req),
    });
    res.end('Forbidden');
    return;
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, {
        'Content-Type': 'text/plain; charset=utf-8',
        ...buildSecurityHeaders(req),
      });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      ...buildSecurityHeaders(req),
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

export async function createAppServer({
  mongoUri,
  dbName,
  backend = process.env.STORE_BACKEND || 'mongo',
  store: customStore = null,
  authRequired: customAuthRequired,
  rateLimitMax = Number(process.env.RATE_LIMIT_MAX) || 120,
  rateLimitWindowMs = 60_000,
  connectOnCreate = true,
} = {}) {
  const useFirestore = customStore
    ? customStore.backend === 'firestore' || Boolean(customAuthRequired)
    : String(backend).toLowerCase() === 'firestore';

  let store;
  if (customStore) {
    store = customStore;
  } else if (useFirestore) {
    const { createFirestoreStore } = await import('./db/firestore.mjs');
    store = createFirestoreStore({
      projectId: process.env.GOOGLE_CLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID,
    });
  } else {
    store = createMongoStore({ uri: mongoUri, dbName });
  }

  const authRequired =
    typeof customAuthRequired === 'boolean' ? customAuthRequired : useFirestore;
  const allowedOrigins = getAllowedOrigins({ useFirestore });
  const checkRateLimit = createRateLimiter({ max: rateLimitMax, windowMs: rateLimitWindowMs });

  if (connectOnCreate && typeof store.connectMongo === 'function') {
    await store.connectMongo();
  }

  async function requireUser(req, res, corsHeaders) {
    if (!authRequired) return { uid: 'local' };
    const token = extractBearerToken(req);
    if (!token) {
      sendJson(req, res, 401, { ok: false, error: 'Inicia sesión para continuar' }, { corsHeaders });
      return null;
    }
    try {
      const decoded = await store.verifyIdToken(token);
      if (!decoded || !decoded.uid) {
        sendJson(req, res, 401, { ok: false, error: 'Sesión inválida o caducada' }, { corsHeaders });
        return null;
      }
      return {
        uid: String(decoded.uid),
        email: decoded.email || '',
        displayName: decoded.name || '',
      };
    } catch {
      sendJson(req, res, 401, { ok: false, error: 'Sesión inválida o caducada' }, { corsHeaders });
      return null;
    }
  }

  const server = http.createServer(async (req, res) => {
    const corsHeaders = buildCorsHeaders(req, allowedOrigins);
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      let pathname;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch {
        res.writeHead(400, {
          'Content-Type': 'text/plain; charset=utf-8',
          ...buildSecurityHeaders(req),
        });
        res.end('Bad request');
        return;
      }

      if (pathname.startsWith('/api/')) {
        if (req.method === 'OPTIONS') {
          res.writeHead(204, {
            ...buildSecurityHeaders(req, { isApi: true }),
            ...corsHeaders,
          });
          res.end();
          return;
        }

        const rate = checkRateLimit(getClientIp(req));
        if (!rate.allowed) {
          sendJson(
            req,
            res,
            429,
            { ok: false, error: 'Demasiadas peticiones, inténtalo en un minuto' },
            { corsHeaders, extraHeaders: { 'Retry-After': String(rate.retryAfterSec) } }
          );
          return;
        }

        if (req.method === 'GET' && pathname === '/api/health') {
          const connected = store.isConnected();
          sendJson(
            req,
            res,
            200,
            {
              ok: true,
              mongo: !useFirestore && connected,
              firestore: useFirestore && connected,
              backend: useFirestore ? 'firestore' : 'mongo',
              authRequired,
              mode: connected ? (useFirestore ? 'firestore' : 'mongo') : 'static-fallback',
              ...(!useFirestore ? { dbName: store.getDbName() } : {}),
            },
            { corsHeaders }
          );
          return;
        }

        if (req.method === 'GET' && pathname === '/api/config') {
          sendJson(
            req,
            res,
            200,
            {
              ok: true,
              backend: useFirestore ? 'firestore' : 'mongo',
              authRequired,
              firebase: getPublicFirebaseConfig(),
            },
            { corsHeaders }
          );
          return;
        }

        if (req.method === 'GET' && pathname === '/api/salt-scores') {
          const items = await getSaltScores();
          sendJson(
            req,
            res,
            200,
            { ok: true, items },
            { corsHeaders, extraHeaders: { 'Cache-Control': 'public, max-age=3600' } }
          );
          return;
        }

        if (req.method === 'GET' && pathname === '/api/meta-staples') {
          const fmt = String(url.searchParams.get('format') || '').trim().toLowerCase();
          if (!MTGTOP8_FORMATS[fmt]) {
            sendJson(
              req,
              res,
              400,
              { ok: false, error: 'Formato 1v1 no soportado para metajuego' },
              { corsHeaders }
            );
            return;
          }
          const data = await getMetaStaples(fmt);
          sendJson(
            req,
            res,
            200,
            { ok: true, ...data },
            { corsHeaders, extraHeaders: { 'Cache-Control': 'public, max-age=3600' } }
          );
          return;
        }

        if (pathname === '/api/profile') {
          if (!useFirestore && !store.getUserProfile) {
            sendJson(req, res, 404, { ok: false, error: 'Perfil solo disponible con Firestore' }, { corsHeaders });
            return;
          }
          if (!store.isConnected()) {
            sendJson(req, res, 503, { ok: false, error: 'Firestore no disponible' }, { corsHeaders });
            return;
          }
          const user = await requireUser(req, res, corsHeaders);
          if (!user) return;
          if (req.method === 'GET') {
            const profile = await store.getUserProfile(user.uid);
            sendJson(req, res, 200, { ok: true, profile }, { corsHeaders });
            return;
          }
          if (req.method === 'PUT') {
            if (!isJsonContentType(req)) {
              sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders });
              return;
            }
            let body;
            try {
              body = await readJsonBody(req);
            } catch (err) {
              sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
              corsHeaders,
              extraHeaders: err.statusCode === 413 ? { Connection: 'close' } : {},
            });
              return;
            }
            const profile = await store.upsertUserProfile(user.uid, {
              displayName: user.displayName || body.displayName,
              email: user.email || body.email,
              preferences: body.preferences,
            });
            sendJson(req, res, 200, { ok: true, profile }, { corsHeaders });
            return;
          }
        }

        const unavailableMsg = useFirestore ? 'Firestore no disponible' : 'MongoDB no disponible';

        if (req.method === 'GET' && pathname === '/api/tournaments') {
          if (!store.isConnected()) {
            sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
            return;
          }
          const user = await requireUser(req, res, corsHeaders);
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
          sendJson(
            req,
            res,
            200,
            { ok: true, source: useFirestore ? 'firestore' : 'mongo', items },
            { corsHeaders }
          );
          return;
        }

        if (req.method === 'POST' && pathname === '/api/tournaments') {
          if (!store.isConnected()) {
            sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
            return;
          }
          const user = await requireUser(req, res, corsHeaders);
          if (!user) return;
          if (!isJsonContentType(req)) {
            sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders });
            return;
          }
          let body;
          try {
            body = await readJsonBody(req);
          } catch (err) {
            sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
              corsHeaders,
              extraHeaders: err.statusCode === 413 ? { Connection: 'close' } : {},
            });
            return;
          }
          const cleanBody = sanitizeTournamentPayload(body);
          const record =
            typeof calc.buildTournamentRecord === 'function'
              ? calc.buildTournamentRecord(cleanBody)
              : fallbackNormalizeTournament(cleanBody);
          delete record.uid;
          delete record._id;
          delete record.id;
          const item = await store.insertTournament(record, { uid: user.uid });
          sendJson(req, res, 201, { ok: true, item }, { corsHeaders });
          return;
        }

        const deleteMatch = pathname.match(/^\/api\/tournaments\/([^/]+)$/);
        if (req.method === 'DELETE' && deleteMatch) {
          if (!store.isConnected()) {
            sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
            return;
          }
          const user = await requireUser(req, res, corsHeaders);
          if (!user) return;
          const id = deleteMatch[1];
          const deleted = await store.deleteTournament(id, { uid: user.uid });
          if (!deleted) {
            sendJson(req, res, 404, { ok: false, error: 'Torneo no encontrado' }, { corsHeaders });
            return;
          }
          sendJson(req, res, 200, { ok: true }, { corsHeaders });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/insights') {
          if (!store.isConnected()) {
            sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
            return;
          }
          const user = await requireUser(req, res, corsHeaders);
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

          sendJson(req, res, 200, { ok: true, mongoAggregation, insights }, { corsHeaders });
          return;
        }

        sendJson(req, res, 404, { ok: false, error: 'Endpoint no encontrado' }, { corsHeaders });
        return;
      }

      if (req.method === 'GET') {
        serveStatic(req, pathname, res);
        return;
      }

      res.writeHead(405, {
        'Content-Type': 'text/plain; charset=utf-8',
        ...buildSecurityHeaders(req),
      });
      res.end('Method not allowed');
    } catch (err) {
      console.error('[server] Unhandled error:', err?.message || err);
      sendJson(req, res, 500, { ok: false, error: 'Error interno del servidor' }, { corsHeaders });
    }
  });

  async function close() {
    await new Promise((resolve) => {
      if (!server.listening) return resolve();
      server.close(() => resolve());
    });
    if (typeof store.closeMongo === 'function') {
      await store.closeMongo();
    }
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
