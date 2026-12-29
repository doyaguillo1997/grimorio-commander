import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createMongoStore } from './db/mongo.mjs';
import * as calc from './public/calc.mjs';
import { SALT_SCORES_SNAPSHOT } from './public/salt-scores.mjs';
import {
  ACCOUNT_STATUSES,
  ADMIN_ROLES,
  PLAN_TIERS,
  WORKSPACE_ROLES,
  aggregateServiceCosts,
  computeGlobalAdminStats,
  computeUserConsumption,
  extractTournamentStats,
  getPermissionsForRole,
  hasPermission,
  isValidEmail,
  normalizeEmail,
  parseOwnerEmailsFromEnv,
} from './lib/admin-metrics.mjs';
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
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization, X-Workspace-Uid',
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
  let rawPath = reqPath;
  if (rawPath === '/') rawPath = '/index.html';
  else if (rawPath === '/admin' || rawPath === '/admin/') rawPath = '/admin/index.html';
  const isAdminPath = rawPath === '/admin/index.html' || rawPath.startsWith('/admin/');
  const extraHeaders = isAdminPath ? { 'X-Robots-Tag': 'noindex, nofollow' } : {};

  const normalized = path.posix.normalize(rawPath);
  const segments = normalized.split('/').filter(Boolean);
  if (segments.some((seg) => seg.startsWith('.') || seg === '..')) {
    res.writeHead(403, {
      'Content-Type': 'text/plain; charset=utf-8',
      ...buildSecurityHeaders(req),
      ...extraHeaders,
    });
    res.end('Forbidden');
    return;
  }

  const filePath = path.resolve(PUBLIC_DIR, `.${normalized}`);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, {
      'Content-Type': 'text/plain; charset=utf-8',
      ...buildSecurityHeaders(req),
      ...extraHeaders,
    });
    res.end('Forbidden');
    return;
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, {
        'Content-Type': 'text/plain; charset=utf-8',
        ...buildSecurityHeaders(req),
        ...extraHeaders,
      });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      ...buildSecurityHeaders(req),
      ...extraHeaders,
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
  env = process.env,
  adminFetchImpl,
  adminTokenProvider,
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
      projectId: env.GOOGLE_CLOUD_PROJECT || env.FIREBASE_PROJECT_ID,
    });
  } else {
    store = createMongoStore({ uri: mongoUri, dbName });
  }

  const authRequired =
    typeof customAuthRequired === 'boolean' ? customAuthRequired : useFirestore;
  const allowedOrigins = getAllowedOrigins({ useFirestore });
  const checkRateLimit = createRateLimiter({ max: rateLimitMax, windowMs: rateLimitWindowMs });
  const ownerEmails = new Set(parseOwnerEmailsFromEnv(env));
  const adminNoIndexHeaders = { 'X-Robots-Tag': 'noindex, nofollow' };

  if (connectOnCreate && typeof store.connectMongo === 'function') {
    await store.connectMongo();
  }

  async function requireUser(req, res, corsHeaders, { extraHeaders = {} } = {}) {
    if (!authRequired) return { uid: 'local', email: '', emailVerified: false, displayName: 'Local' };
    const token = extractBearerToken(req);
    if (!token) {
      sendJson(req, res, 401, { ok: false, error: 'Inicia sesión para continuar' }, { corsHeaders, extraHeaders });
      return null;
    }
    try {
      const decoded = await store.verifyIdToken(token);
      if (!decoded || !decoded.uid) {
        sendJson(req, res, 401, { ok: false, error: 'Sesión inválida o caducada' }, { corsHeaders, extraHeaders });
        return null;
      }
      return {
        uid: String(decoded.uid),
        email: normalizeEmail(decoded.email || ''),
        emailVerified: decoded.email_verified === true,
        displayName: decoded.name || '',
        signInProvider: String(decoded.firebase?.sign_in_provider || ''),
      };
    } catch {
      sendJson(req, res, 401, { ok: false, error: 'Sesión inválida o caducada' }, { corsHeaders, extraHeaders });
      return null;
    }
  }

  async function ensureAccountNotSuspended(req, res, targetUid, corsHeaders) {
    if (!authRequired || typeof store.getUserAdminStatus !== 'function') return true;
    const status = await store.getUserAdminStatus(targetUid);
    if (status === 'suspended') {
      sendJson(
        req,
        res,
        403,
        { ok: false, error: 'Esta cuenta está suspendida temporalmente.' },
        { corsHeaders }
      );
      return false;
    }
    return true;
  }

  async function resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess = 'read' } = {}) {
    const requested = String(req.headers['x-workspace-uid'] || '').trim();
    if (!requested || requested === user.uid) {
      return { workspaceUid: user.uid, role: 'owner', isShared: false };
    }
    if (!authRequired || typeof store.getMemberAccess !== 'function') {
      sendJson(req, res, 403, { ok: false, error: 'Acceso a espacio compartido no disponible' }, { corsHeaders });
      return null;
    }
    if (!user.email || !user.emailVerified) {
      sendJson(
        req,
        res,
        403,
        { ok: false, error: 'Verifica tu correo de Google para acceder a cuentas compartidas' },
        { corsHeaders }
      );
      return null;
    }
    const membership = await store.getMemberAccess(requested, user.email);
    if (!membership) {
      sendJson(req, res, 403, { ok: false, error: 'No tienes acceso a esta cuenta' }, { corsHeaders });
      return null;
    }
    const role = WORKSPACE_ROLES.includes(String(membership.role)) ? String(membership.role) : 'viewer';
    if (requiredAccess === 'write' && role !== 'editor') {
      sendJson(
        req,
        res,
        403,
        { ok: false, error: 'Tu acceso en esta cuenta es de solo lectura' },
        { corsHeaders }
      );
      return null;
    }
    return { workspaceUid: requested, role, isShared: true };
  }

  async function resolveAdminIdentity(user) {
    if (!user || !user.email || !user.emailVerified) return null;
    if (ownerEmails.has(user.email)) {
      return {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName || user.email,
        role: 'owner',
        source: 'env',
        protected: true,
        permissions: getPermissionsForRole('owner'),
      };
    }
    if (typeof store.getAdminUserByEmail === 'function') {
      const record = await store.getAdminUserByEmail(user.email);
      if (record && record.active !== false) {
        const role = ADMIN_ROLES.includes(String(record.role)) ? String(record.role) : 'viewer';
        return {
          uid: user.uid,
          email: user.email,
          displayName: record.displayName || user.displayName || user.email,
          role,
          source: 'firestore',
          protected: false,
          permissions: getPermissionsForRole(role),
        };
      }
    }
    return null;
  }

  async function auditLog(action, admin, target = '', details = {}) {
    if (typeof store.appendAdminAuditLog !== 'function') return;
    await store.appendAdminAuditLog({
      action,
      actorEmail: admin?.email || '',
      actorRole: admin?.role || '',
      target,
      details,
    });
  }

  async function requireAdmin(req, res, corsHeaders, permission = null) {
    const user = await requireUser(req, res, corsHeaders, { extraHeaders: adminNoIndexHeaders });
    if (!user) return null;
    if (user.signInProvider && user.signInProvider !== 'google.com') {
      await auditLog('admin.login_denied', { email: user.email || user.uid, role: 'non-google' }, '/admin', {
        reason: 'non_google_provider',
        provider: user.signInProvider,
      });
      sendJson(
        req,
        res,
        403,
        { ok: false, code: 'non_google_provider', error: 'El portal de administración requiere iniciar sesión con una cuenta de Google.' },
        { corsHeaders, extraHeaders: adminNoIndexHeaders }
      );
      return null;
    }
    if (!user.email || !user.emailVerified) {
      await auditLog('admin.login_denied', { email: user.email || user.uid, role: 'unverified' }, '/admin', {
        reason: 'email_not_verified',
      });
      sendJson(
        req,
        res,
        403,
        { ok: false, code: 'email_not_verified', error: 'Se requiere una cuenta de Google con correo verificado para acceder a /admin.' },
        { corsHeaders, extraHeaders: adminNoIndexHeaders }
      );
      return null;
    }
    const admin = await resolveAdminIdentity(user);
    if (!admin) {
      let cleanup = null;
      let deletedOrphanAuthUser = false;
      if (typeof store.deleteOrphanAuthUserIfNoAppData === 'function') {
        cleanup = await store.deleteOrphanAuthUserIfNoAppData(user.uid, { email: user.email }).catch((err) => ({
          deleted: false,
          reason: err?.code || err?.message || 'delete_failed',
        }));
        deletedOrphanAuthUser = Boolean(cleanup?.deleted);
      }
      const skipAuditReasons = new Set([
        'has_app_data',
        'has_shared_workspace_access',
        'existing_auth_account',
      ]);
      await auditLog('admin.login_denied', { email: user.email, role: 'none' }, '/admin', {
        reason: 'not_in_allowlist',
        ...(deletedOrphanAuthUser ? { deletedOrphanAuthUser: true } : {}),
        ...(cleanup && !cleanup.deleted && cleanup.reason && !skipAuditReasons.has(cleanup.reason)
          ? { orphanCleanupReason: String(cleanup.reason).slice(0, 120) }
          : {}),
      });
      sendJson(
        req,
        res,
        403,
        { ok: false, code: 'not_in_allowlist', error: 'No tienes permisos de administrador. El acceso es solo por invitación.' },
        { corsHeaders, extraHeaders: adminNoIndexHeaders }
      );
      return null;
    }
    if (permission && !hasPermission(admin.role, permission)) {
      sendJson(
        req,
        res,
        403,
        { ok: false, error: 'Tu rol de administrador no tiene permiso para esta acción.' },
        { corsHeaders, extraHeaders: adminNoIndexHeaders }
      );
      return null;
    }
    return admin;
  }

  async function readCombinedAdminList() {
    const list = [];
    const seen = new Set();
    for (const email of ownerEmails) {
      seen.add(email);
      list.push({
        id: `env:${email}`,
        email,
        displayName: 'Propietario (Entorno)',
        role: 'owner',
        source: 'env',
        protected: true,
        active: true,
      });
    }
    if (typeof store.listAdminUsers === 'function') {
      const dbAdmins = await store.listAdminUsers();
      for (const rec of dbAdmins) {
        const email = normalizeEmail(rec.email);
        if (!email || seen.has(email)) continue;
        seen.add(email);
        list.push({
          ...rec,
          email,
          source: 'firestore',
          protected: false,
          active: rec.active !== false,
        });
      }
    }
    return list;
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

        if (req.method === 'GET' && pathname === '/api/account/workspaces') {
          if (!store.isConnected()) {
            sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
            return;
          }
          const user = await requireUser(req, res, corsHeaders);
          if (!user) return;
          const own = {
            ownerUid: user.uid,
            ownerEmail: user.email || '',
            ownerName: user.displayName || user.email || 'Mi cuenta',
            role: 'owner',
            isOwn: true,
          };
          const shared =
            user.email && user.emailVerified && typeof store.listWorkspacesForEmail === 'function'
              ? await store.listWorkspacesForEmail(user.email)
              : [];
          const workspaces = [
            own,
            ...shared
              .filter((w) => w.ownerUid && w.ownerUid !== user.uid)
              .map((w) => ({ ...w, isOwn: false })),
          ];
          sendJson(req, res, 200, { ok: true, workspaces }, { corsHeaders });
          return;
        }

        if (pathname === '/api/account/members') {
          if (!store.isConnected()) {
            sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
            return;
          }
          if (typeof store.listAccountMembers !== 'function') {
            sendJson(req, res, 404, { ok: false, error: 'IAM solo disponible con Firestore' }, { corsHeaders });
            return;
          }
          const user = await requireUser(req, res, corsHeaders);
          if (!user) return;
          if (req.method === 'GET') {
            const members = await store.listAccountMembers(user.uid);
            sendJson(req, res, 200, { ok: true, members }, { corsHeaders });
            return;
          }
          if (req.method === 'POST') {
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
            const allowed = await ensureAccountNotSuspended(req, res, user.uid, corsHeaders);
            if (!allowed) return;
            const email = normalizeEmail(body.email);
            if (!isValidEmail(email)) {
              sendJson(req, res, 400, { ok: false, error: 'Introduce un correo de Google válido' }, { corsHeaders });
              return;
            }
            if (user.email && email === user.email) {
              sendJson(req, res, 400, { ok: false, error: 'Ya eres el propietario de esta cuenta' }, { corsHeaders });
              return;
            }
            const rawRole = body.role === undefined || body.role === null || body.role === '' ? 'viewer' : String(body.role);
            if (!WORKSPACE_ROLES.includes(rawRole)) {
              sendJson(req, res, 400, { ok: false, error: `Rol inválido. Valores permitidos: ${WORKSPACE_ROLES.join(', ')}` }, { corsHeaders });
              return;
            }
            const member = await store.addAccountMember(user.uid, {
              email,
              role: rawRole,
              displayName: String(body.displayName || '').trim().slice(0, 100),
              invitedBy: user.email || user.uid,
              ownerMeta: { email: user.email, displayName: user.displayName },
            });
            sendJson(req, res, 201, { ok: true, member }, { corsHeaders });
            return;
          }
        }

        const memberMatch = pathname.match(/^\/api\/account\/members\/([^/]+)$/);
        if (memberMatch) {
          if (!store.isConnected()) {
            sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
            return;
          }
          if (typeof store.updateAccountMemberRole !== 'function') {
            sendJson(req, res, 404, { ok: false, error: 'IAM solo disponible con Firestore' }, { corsHeaders });
            return;
          }
          const user = await requireUser(req, res, corsHeaders);
          if (!user) return;
          const allowed = await ensureAccountNotSuspended(req, res, user.uid, corsHeaders);
          if (!allowed) return;
          const memberId = memberMatch[1];
          if (req.method === 'PATCH') {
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
            if (!WORKSPACE_ROLES.includes(String(body.role))) {
              sendJson(req, res, 400, { ok: false, error: 'Rol inválido' }, { corsHeaders });
              return;
            }
            const member = await store.updateAccountMemberRole(user.uid, memberId, String(body.role));
            if (!member) {
              sendJson(req, res, 404, { ok: false, error: 'Acceso no encontrado' }, { corsHeaders });
              return;
            }
            sendJson(req, res, 200, { ok: true, member }, { corsHeaders });
            return;
          }
          if (req.method === 'DELETE') {
            const deleted = await store.removeAccountMember(user.uid, memberId);
            if (!deleted) {
              sendJson(req, res, 404, { ok: false, error: 'Acceso no encontrado' }, { corsHeaders });
              return;
            }
            sendJson(req, res, 200, { ok: true }, { corsHeaders });
            return;
          }
        }

        if (pathname.startsWith('/api/admin/')) {
          if (!store.isConnected()) {
            sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
            return;
          }

          if (req.method === 'GET' && pathname === '/api/admin/me') {
            const admin = await requireAdmin(req, res, corsHeaders);
            if (!admin) return;
            sendJson(req, res, 200, { ok: true, admin }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
            return;
          }

          if (req.method === 'GET' && pathname === '/api/admin/overview') {
            const admin = await requireAdmin(req, res, corsHeaders, 'stats:read');
            if (!admin) return;
            const [{ users, tournamentsByUser, membersByUser }, admins, customServices] = await Promise.all([
              typeof store.listAllUsersDataForAdmin === 'function'
                ? store.listAllUsersDataForAdmin()
                : { users: [], tournamentsByUser: new Map(), membersByUser: new Map() },
              readCombinedAdminList(),
              typeof store.listAdminServices === 'function' ? store.listAdminServices() : [],
            ]);
            const stats = computeGlobalAdminStats({ users, tournamentsByUser, membersByUser, admins });
            const costs = await aggregateServiceCosts({
              env,
              globalTotals: stats.totals,
              customServices,
              ...(adminFetchImpl ? { fetchImpl: adminFetchImpl } : {}),
              ...(adminTokenProvider ? { tokenProvider: adminTokenProvider } : {}),
            });
            sendJson(
              req,
              res,
              200,
              {
                ok: true,
                totals: stats.totals,
                byCurrency: stats.byCurrency,
                byFormat: stats.byFormat,
                byMonth: stats.byMonth,
                topUsers: stats.topUsers,
                costSummary: {
                  totalMonthlyCost: costs.totalMonthlyCost,
                  totalsByCurrency: costs.totalsByCurrency,
                  hasMixedCurrencies: costs.hasMixedCurrencies,
                  currency: costs.currency,
                  mode: costs.mode,
                  generatedAt: costs.generatedAt,
                },
              },
              { corsHeaders, extraHeaders: adminNoIndexHeaders }
            );
            return;
          }

          if (req.method === 'GET' && pathname === '/api/admin/costs') {
            const admin = await requireAdmin(req, res, corsHeaders, 'costs:read');
            if (!admin) return;
            const [{ users, tournamentsByUser, membersByUser }, admins, customServices] = await Promise.all([
              typeof store.listAllUsersDataForAdmin === 'function'
                ? store.listAllUsersDataForAdmin()
                : { users: [], tournamentsByUser: new Map(), membersByUser: new Map() },
              readCombinedAdminList(),
              typeof store.listAdminServices === 'function' ? store.listAdminServices() : [],
            ]);
            const stats = computeGlobalAdminStats({ users, tournamentsByUser, membersByUser, admins });
            const costs = await aggregateServiceCosts({
              env,
              globalTotals: stats.totals,
              customServices,
              ...(adminFetchImpl ? { fetchImpl: adminFetchImpl } : {}),
              ...(adminTokenProvider ? { tokenProvider: adminTokenProvider } : {}),
            });
            sendJson(req, res, 200, { ok: true, ...costs }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
            return;
          }

          const ALLOWED_SERVICE_CURRENCIES = ['EUR', 'USD'];
          function validateAdminServicePayload(body) {
            if (body.monthlyCostUsd !== undefined && body.monthlyCostUsd !== null && body.monthlyCostUsd !== '') {
              const parsedCost = Number(body.monthlyCostUsd);
              if (!Number.isFinite(parsedCost) || parsedCost < 0) {
                return 'Coste mensual inválido (debe ser >= 0)';
              }
            }
            if (body.currency !== undefined && body.currency !== null && String(body.currency).trim() !== '') {
              const cur = String(body.currency).trim().toUpperCase();
              if (!ALLOWED_SERVICE_CURRENCIES.includes(cur)) {
                return `Divisa inválida. Valores permitidos: ${ALLOWED_SERVICE_CURRENCIES.join(', ')}`;
              }
            }
            if (body.consoleUrl !== undefined && String(body.consoleUrl || '').trim() !== '') {
              if (!sanitizeHttpsUrl(String(body.consoleUrl))) {
                return 'La URL de consola debe empezar por https://';
              }
            }
            return null;
          }

          if (pathname === '/api/admin/services') {
            if (req.method === 'GET') {
              const admin = await requireAdmin(req, res, corsHeaders, 'costs:read');
              if (!admin) return;
              const services = typeof store.listAdminServices === 'function' ? await store.listAdminServices() : [];
              sendJson(req, res, 200, { ok: true, services }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
              return;
            }
            if (req.method === 'POST') {
              const admin = await requireAdmin(req, res, corsHeaders, 'admins:manage');
              if (!admin) return;
              if (!isJsonContentType(req)) {
                sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              let body;
              try {
                body = await readJsonBody(req);
              } catch (err) {
                sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
                  corsHeaders,
                  extraHeaders: { ...adminNoIndexHeaders, ...(err.statusCode === 413 ? { Connection: 'close' } : {}) },
                });
                return;
              }
              if (typeof store.upsertAdminService !== 'function') {
                sendJson(req, res, 501, { ok: false, error: 'No soportado en este backend' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              const validationErr = validateAdminServicePayload(body);
              if (validationErr) {
                sendJson(req, res, 400, { ok: false, error: validationErr }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              try {
                const hasRawId = body.id !== undefined && body.id !== null && String(body.id).trim() !== '';
                const requestedId = hasRawId ? String(body.id).replace(/[^a-zA-Z0-9_-]/g, '') : '';
                if (hasRawId && !requestedId) {
                  sendJson(req, res, 400, { ok: false, error: 'ID de servicio inválido' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                  return;
                }
                const prev = requestedId && typeof store.listAdminServices === 'function'
                  ? (await store.listAdminServices()).find((s) => s.id === requestedId) || null
                  : null;
                const existing = Boolean(prev);
                const normalizedCurrency =
                  body.currency === undefined || body.currency === null || String(body.currency).trim() === ''
                    ? String(prev?.currency || 'USD').trim().toUpperCase()
                    : String(body.currency).trim().toUpperCase();
                const service = await store.upsertAdminService({
                  ...(prev || {}),
                  ...body,
                  ...(requestedId ? { id: requestedId } : {}),
                  currency: normalizedCurrency,
                  updatedBy: admin.email,
                });
                await auditLog(existing ? 'service.updated' : 'service.added', admin, service.name, {
                  id: service.id,
                  monthlyCostUsd: service.monthlyCostUsd,
                  currency: service.currency || normalizedCurrency,
                });
                sendJson(req, res, existing ? 200 : 201, { ok: true, service }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
              } catch (err) {
                sendJson(req, res, 400, { ok: false, error: err.message }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
              }
              return;
            }
          }

          const adminServiceMatch = pathname.match(/^\/api\/admin\/services\/([^/]+)$/);
          if (adminServiceMatch && req.method === 'PUT') {
            const admin = await requireAdmin(req, res, corsHeaders, 'admins:manage');
            if (!admin) return;
            if (!isJsonContentType(req)) {
              sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
              return;
            }
            let body;
            try {
              body = await readJsonBody(req);
            } catch (err) {
              sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
                corsHeaders,
                extraHeaders: { ...adminNoIndexHeaders, ...(err.statusCode === 413 ? { Connection: 'close' } : {}) },
              });
              return;
            }
            if (typeof store.upsertAdminService !== 'function') {
              sendJson(req, res, 501, { ok: false, error: 'No soportado en este backend' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
              return;
            }
            const id = String(adminServiceMatch[1] || '').replace(/[^a-zA-Z0-9_-]/g, '');
            const currentServices = typeof store.listAdminServices === 'function' ? await store.listAdminServices() : [];
            const prev = currentServices.find((s) => s.id === id);
            if (!prev) {
              sendJson(req, res, 404, { ok: false, error: 'Servicio no encontrado' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
              return;
            }
            const validationErr = validateAdminServicePayload(body);
            if (validationErr) {
              sendJson(req, res, 400, { ok: false, error: validationErr }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
              return;
            }
            try {
              const normalizedCurrency =
                body.currency === undefined || body.currency === null || String(body.currency).trim() === ''
                  ? String(prev.currency || 'USD').trim().toUpperCase()
                  : String(body.currency).trim().toUpperCase();
              const service = await store.upsertAdminService({
                ...prev,
                ...body,
                id,
                currency: normalizedCurrency,
                updatedBy: admin.email,
              });
              await auditLog('service.updated', admin, service.name, {
                id: service.id,
                monthlyCostUsd: service.monthlyCostUsd,
                currency: service.currency || normalizedCurrency,
              });
              sendJson(req, res, 200, { ok: true, service }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
            } catch (err) {
              sendJson(req, res, 400, { ok: false, error: err.message }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
            }
            return;
          }
          if (req.method === 'DELETE' && adminServiceMatch) {
            const admin = await requireAdmin(req, res, corsHeaders, 'admins:manage');
            if (!admin) return;
            const id = adminServiceMatch[1];
            const deleted = typeof store.removeAdminService === 'function' ? await store.removeAdminService(id) : false;
            if (!deleted) {
              sendJson(req, res, 404, { ok: false, error: 'Servicio no encontrado' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
              return;
            }
            await auditLog('service.removed', admin, id);
            sendJson(req, res, 200, { ok: true }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
            return;
          }

          if (req.method === 'GET' && pathname === '/api/admin/users') {
            const admin = await requireAdmin(req, res, corsHeaders, 'users:read');
            if (!admin) return;
            const [{ users, tournamentsByUser, membersByUser }, admins] = await Promise.all([
              typeof store.listAllUsersDataForAdmin === 'function'
                ? store.listAllUsersDataForAdmin()
                : { users: [], tournamentsByUser: new Map(), membersByUser: new Map() },
              readCombinedAdminList(),
            ]);
            const stats = computeGlobalAdminStats({ users, tournamentsByUser, membersByUser, admins });
            const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
            const tier = String(url.searchParams.get('tier') || '').trim().toLowerCase();
            let list = stats.users;
            if (q) {
              list = list.filter((u) =>
                `${u.email} ${u.displayName} ${u.uid}`.toLowerCase().includes(q)
              );
            }
            if (tier && tier !== 'all') {
              list = list.filter((u) => (u.adminMeta?.planTier || u.suggestedPlan?.tier) === tier);
            }
            sendJson(req, res, 200, { ok: true, users: list, totals: stats.totals }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
            return;
          }

          const adminUserMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
          if (adminUserMatch) {
            const targetUid = adminUserMatch[1];
            if (req.method === 'GET') {
              const admin = await requireAdmin(req, res, corsHeaders, 'users:read');
              if (!admin) return;
              const { users, tournamentsByUser, membersByUser } =
                typeof store.listAllUsersDataForAdmin === 'function'
                  ? await store.listAllUsersDataForAdmin()
                  : { users: [], tournamentsByUser: new Map(), membersByUser: new Map() };
              const userRec = users.find((u) => u.uid === targetUid);
              if (!userRec) {
                sendJson(req, res, 404, { ok: false, error: 'Usuario no encontrado' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              const tournaments = tournamentsByUser.get(targetUid) || [];
              const members = membersByUser.get(targetUid) || [];
              const summary = computeUserConsumption(userRec, tournaments, members);
              const recentTournaments = [...tournaments]
                .sort((a, b) => String(b.playedAt || '').localeCompare(String(a.playedAt || '')))
                .slice(0, 25)
                .map((t) => {
                  const st = extractTournamentStats(t);
                  return {
                    id: t.id,
                    name: t.name || 'Torneo',
                    playedAt: t.playedAt || '',
                    format: t.format || 'commander',
                    currency: t.currency || 'eur',
                    players: st.players,
                    totalRevenue: st.revenue,
                    totalCost: st.cost,
                    netProfit: st.netProfit,
                    prizeMarket: st.prizeMarket,
                    prizeCost: st.prizeCost,
                  };
                });
              sendJson(
                req,
                res,
                200,
                { ok: true, user: summary, members, recentTournaments },
                { corsHeaders, extraHeaders: adminNoIndexHeaders }
              );
              return;
            }
            if (req.method === 'PATCH') {
              const admin = await requireAdmin(req, res, corsHeaders, 'users:manage');
              if (!admin) return;
              if (!isJsonContentType(req)) {
                sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              let body;
              try {
                body = await readJsonBody(req);
              } catch (err) {
                sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
                  corsHeaders,
                  extraHeaders: { ...adminNoIndexHeaders, ...(err.statusCode === 413 ? { Connection: 'close' } : {}) },
                });
                return;
              }
              if (typeof store.updateUserAdminMeta !== 'function') {
                sendJson(req, res, 501, { ok: false, error: 'No soportado en este backend' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              if ('planTier' in body && body.planTier !== null && body.planTier !== '' && !PLAN_TIERS.includes(String(body.planTier))) {
                sendJson(req, res, 400, { ok: false, error: `Plan inválido. Valores permitidos: ${PLAN_TIERS.join(', ')}` }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              if ('status' in body && !ACCOUNT_STATUSES.includes(String(body.status))) {
                sendJson(req, res, 400, { ok: false, error: `Estado inválido. Valores permitidos: ${ACCOUNT_STATUSES.join(', ')}` }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              try {
                const adminMeta = await store.updateUserAdminMeta(targetUid, body, admin.email);
                await auditLog('user.meta_updated', admin, targetUid, {
                  planTier: adminMeta.planTier ?? null,
                  status: adminMeta.status || 'active',
                });
                sendJson(req, res, 200, { ok: true, adminMeta }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
              } catch (err) {
                sendJson(req, res, 400, { ok: false, error: err.message }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
              }
              return;
            }
          }

          if (pathname === '/api/admin/iam') {
            if (req.method === 'GET') {
              const admin = await requireAdmin(req, res, corsHeaders, 'admins:manage');
              if (!admin) return;
              const admins = await readCombinedAdminList();
              sendJson(req, res, 200, { ok: true, admins }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
              return;
            }
            if (req.method === 'POST') {
              const admin = await requireAdmin(req, res, corsHeaders, 'admins:manage');
              if (!admin) return;
              if (!isJsonContentType(req)) {
                sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              let body;
              try {
                body = await readJsonBody(req);
              } catch (err) {
                sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
                  corsHeaders,
                  extraHeaders: { ...adminNoIndexHeaders, ...(err.statusCode === 413 ? { Connection: 'close' } : {}) },
                });
                return;
              }
              const email = normalizeEmail(body.email);
              if (!isValidEmail(email)) {
                sendJson(req, res, 400, { ok: false, error: 'Introduce un email de Google válido' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              if (ownerEmails.has(email)) {
                sendJson(req, res, 409, { ok: false, error: 'Este email ya es propietario por configuración de entorno' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              const role = body.role === undefined || body.role === null || body.role === '' ? 'viewer' : String(body.role);
              if (!ADMIN_ROLES.includes(role)) {
                sendJson(req, res, 400, { ok: false, error: `Rol de administrador inválido. Valores permitidos: ${ADMIN_ROLES.join(', ')}` }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              const currentAdmins = await readCombinedAdminList();
              const existingTarget = currentAdmins.find((a) => a.email === email);
              const ownersCount = currentAdmins.filter((a) => a.role === 'owner' && a.active !== false).length;
              if (existingTarget && existingTarget.role === 'owner' && role !== 'owner' && ownersCount <= 1) {
                sendJson(req, res, 400, { ok: false, error: 'Debe existir al menos un propietario activo' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              const created = await store.upsertAdminUser({
                email,
                role,
                displayName: String(body.displayName || '').trim().slice(0, 100),
                addedBy: admin.email,
              });
              await auditLog(existingTarget ? 'admin.updated' : 'admin.added', admin, email, existingTarget ? { from: existingTarget.role, to: role } : { role });
              sendJson(req, res, existingTarget ? 200 : 201, { ok: true, admin: created }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
              return;
            }
          }

          const adminIamMatch = pathname.match(/^\/api\/admin\/iam\/([^/]+)$/);
          if (adminIamMatch) {
            const targetId = adminIamMatch[1];
            const admin = await requireAdmin(req, res, corsHeaders, 'admins:manage');
            if (!admin) return;
            const currentAdmins = await readCombinedAdminList();
            const target = currentAdmins.find(
              (a) => a.id === targetId || a.email === normalizeEmail(targetId)
            );
            if (!target) {
              sendJson(req, res, 404, { ok: false, error: 'Administrador no encontrado' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
              return;
            }
            if (target.protected || target.source === 'env') {
              sendJson(req, res, 400, { ok: false, error: 'Los propietarios definidos por entorno están protegidos' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
              return;
            }
            const ownersCount = currentAdmins.filter((a) => a.role === 'owner' && a.active !== false).length;

            if (req.method === 'PATCH') {
              if (!isJsonContentType(req)) {
                sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              let body;
              try {
                body = await readJsonBody(req);
              } catch (err) {
                sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
                  corsHeaders,
                  extraHeaders: { ...adminNoIndexHeaders, ...(err.statusCode === 413 ? { Connection: 'close' } : {}) },
                });
                return;
              }
              const nextRole = String(body.role || '');
              if (!ADMIN_ROLES.includes(nextRole)) {
                sendJson(req, res, 400, { ok: false, error: 'Rol de administrador inválido' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              if (target.role === 'owner' && nextRole !== 'owner' && ownersCount <= 1) {
                sendJson(req, res, 400, { ok: false, error: 'Debe existir al menos un propietario activo' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              const updated = await store.upsertAdminUser({
                email: target.email,
                role: nextRole,
                displayName: body.displayName ?? target.displayName,
                addedBy: target.addedBy || admin.email,
              });
              await auditLog('admin.updated', admin, target.email, { from: target.role, to: nextRole });
              sendJson(req, res, 200, { ok: true, admin: updated }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
              return;
            }

            if (req.method === 'DELETE') {
              if (target.role === 'owner' && ownersCount <= 1) {
                sendJson(req, res, 400, { ok: false, error: 'No puedes eliminar al último propietario activo' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              const deleted = await store.removeAdminUser(target.id);
              if (!deleted) {
                sendJson(req, res, 404, { ok: false, error: 'Administrador no encontrado' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
                return;
              }
              await auditLog('admin.removed', admin, target.email, { previousRole: target.role });
              sendJson(req, res, 200, { ok: true }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
              return;
            }
          }

          if (req.method === 'GET' && pathname === '/api/admin/audit') {
            const admin = await requireAdmin(req, res, corsHeaders, 'audit:read');
            if (!admin) return;
            const limit = Math.min(300, Math.max(1, Math.trunc(Number(url.searchParams.get('limit')) || 100)));
            const logs = typeof store.listAdminAuditLogs === 'function' ? await store.listAdminAuditLogs({ limit }) : [];
            sendJson(req, res, 200, { ok: true, logs }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
            return;
          }

          sendJson(req, res, 404, { ok: false, error: 'Endpoint de administración no encontrado' }, { corsHeaders, extraHeaders: adminNoIndexHeaders });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/tournaments') {
          if (!store.isConnected()) {
            sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
            return;
          }
          const user = await requireUser(req, res, corsHeaders);
          if (!user) return;
          const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'read' });
          if (!ws) return;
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
            { uid: ws.workspaceUid }
          );
          sendJson(
            req,
            res,
            200,
            { ok: true, source: useFirestore ? 'firestore' : 'mongo', workspaceRole: ws.role, items },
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
          const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'write' });
          if (!ws) return;
          const allowed = await ensureAccountNotSuspended(req, res, ws.workspaceUid, corsHeaders);
          if (!allowed) return;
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
          const ownerMeta =
            ws.workspaceUid === user.uid
              ? { email: user.email, displayName: user.displayName }
              : undefined;
          const item = await store.insertTournament(record, { uid: ws.workspaceUid, ownerMeta });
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
          const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'write' });
          if (!ws) return;
          const allowed = await ensureAccountNotSuspended(req, res, ws.workspaceUid, corsHeaders);
          if (!allowed) return;
          const id = deleteMatch[1];
          const deleted = await store.deleteTournament(id, { uid: ws.workspaceUid });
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
          const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'read' });
          if (!ws) return;
          const currency = url.searchParams.get('currency') || 'eur';
          const format = url.searchParams.get('format') || undefined;
          const from = url.searchParams.get('from') || undefined;
          const to = url.searchParams.get('to') || undefined;

          const [items, mongoAggregation] = await Promise.all([
            store.listTournaments({ format, from, to, limit: 500 }, { uid: ws.workspaceUid }),
            store.aggregateMongoSummary({ currency, format, from, to }, { uid: ws.workspaceUid }),
          ]);

          const insights =
            typeof calc.calcTemporalInsights === 'function'
              ? calc.calcTemporalInsights(items, currency)
              : null;

          sendJson(req, res, 200, { ok: true, workspaceRole: ws.role, mongoAggregation, insights }, { corsHeaders });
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
