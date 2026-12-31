import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  ADMIN_ROLES,
  WORKSPACE_ROLES,
  parseOwnerEmailsFromEnv,
  parsePlayerAllowedEmailsFromEnv,
} from './lib/admin-metrics.mjs';
import {
  PORTAL_MANIFEST,
  createPortalAuthGuards,
} from './modules/portal-identity.mjs';
import { createAdminModule } from './modules/admin.mjs';
import { createStoreModule, getMetaStaples } from './modules/store.mjs';
import { createPlayerModule } from './modules/player.mjs';

export { getMetaStaples };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const JSQR_DIST_PATH = path.resolve(__dirname, 'node_modules/jsqr/dist/jsQR.js');
const PORT = Number(process.env.PORT) || 4173;
const HOST = process.env.LISTEN_HOST || '127.0.0.1';
const MAX_BODY_BYTES = 64 * 1024;
const VALID_SERVICE_MODULES = Object.freeze(['store', 'player', 'admin']);
const SHARED_STATIC_ASSETS = new Set(['/favicon.svg', '/styles.css']);

export function parseServiceModules(rawValue) {
  if (rawValue === undefined || rawValue === null) {
    return new Set(VALID_SERVICE_MODULES);
  }
  const rawList =
    Array.isArray(rawValue) || rawValue instanceof Set
      ? Array.from(rawValue)
      : String(rawValue).split(',');
  const tokens = rawList
    .map((s) => String(s || '').trim().toLowerCase())
    .filter(Boolean);
  if (tokens.length === 0) {
    return new Set(VALID_SERVICE_MODULES);
  }
  const enabled = new Set();
  for (const token of tokens) {
    if (!VALID_SERVICE_MODULES.includes(token)) {
      throw new Error(
        `Invalid SERVICE_MODULES entry "${token}". Allowed: ${VALID_SERVICE_MODULES.join(', ')}`
      );
    }
    enabled.add(token);
  }
  return enabled;
}

function isStaticPathAllowed(normalized, enabledModules) {
  const lower = normalized.toLowerCase();
  if (lower === '/admin' || lower.startsWith('/admin/')) {
    return enabledModules.has('admin');
  }
  if (lower === '/play' || lower.startsWith('/play/') || lower === '/player' || lower.startsWith('/player/')) {
    return enabledModules.has('player');
  }
  if (enabledModules.has('store')) {
    return true;
  }
  if (SHARED_STATIC_ASSETS.has(normalized) || lower.startsWith('/styles/')) {
    return true;
  }
  if ((enabledModules.has('admin') || enabledModules.has('player')) && normalized === '/auth.js') {
    return true;
  }
  return false;
}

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

function buildSecurityHeaders(req, { isApi = false, allowCamera = false } = {}) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': allowCamera
      ? 'camera=(self), microphone=(), geolocation=()'
      : 'camera=(), microphone=(), geolocation=()',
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

function getAllowedOrigins() {
  const configured = String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return new Set(configured);
}

function buildCorsHeaders(req, allowedOrigins) {
  const origin = String(req.headers.origin || '').trim();
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization, X-Organization-Id',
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

function getPublicFirebaseConfig(env = process.env) {
  const apiKey = env.FIREBASE_API_KEY || '';
  const projectId = env.FIREBASE_PROJECT_ID || env.GOOGLE_CLOUD_PROJECT || '';
  const authDomain =
    env.FIREBASE_AUTH_DOMAIN || (projectId ? `${projectId}.firebaseapp.com` : '');
  const appId = env.FIREBASE_APP_ID || '';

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

function serveStatic(req, reqPath, res, enabledModules = new Set(VALID_SERVICE_MODULES)) {
  let normalized = path.posix.normalize(reqPath);
  const lowerBeforeRewrite = normalized.toLowerCase();
  if (normalized === '/' || lowerBeforeRewrite === '/store' || lowerBeforeRewrite === '/store/') {
    normalized = '/index.html';
  } else if (lowerBeforeRewrite === '/admin' || lowerBeforeRewrite === '/admin/') {
    normalized = '/admin/index.html';
  } else if (
    lowerBeforeRewrite === '/play' ||
    lowerBeforeRewrite === '/play/' ||
    lowerBeforeRewrite === '/player' ||
    lowerBeforeRewrite === '/player/'
  ) {
    normalized = '/play/index.html';
  }

  const lowerNormalized = normalized.toLowerCase();
  const isAdminPath = lowerNormalized === '/admin' || lowerNormalized.startsWith('/admin/');
  const isPlayPath =
    lowerNormalized === '/play' ||
    lowerNormalized.startsWith('/play/') ||
    lowerNormalized === '/player' ||
    lowerNormalized.startsWith('/player/');
  const extraHeaders = isAdminPath || isPlayPath ? { 'X-Robots-Tag': 'noindex, nofollow' } : {};

  const segments = normalized.split('/').filter(Boolean);
  if (segments.some((seg) => seg.startsWith('.') || seg === '..')) {
    res.writeHead(403, {
      'Content-Type': 'text/plain; charset=utf-8',
      ...buildSecurityHeaders(req, { allowCamera: isPlayPath }),
      ...extraHeaders,
    });
    res.end('Forbidden');
    return;
  }

  if (!isStaticPathAllowed(normalized, enabledModules)) {
    res.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      ...buildSecurityHeaders(req, { allowCamera: isPlayPath }),
      ...extraHeaders,
    });
    res.end('Not found');
    return;
  }

  if (lowerNormalized === '/play/vendor/jsqr.js') {
    fs.stat(JSQR_DIST_PATH, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404, {
          'Content-Type': 'text/plain; charset=utf-8',
          ...buildSecurityHeaders(req, { allowCamera: true }),
          ...extraHeaders,
        });
        res.end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'public, max-age=86400',
        ...buildSecurityHeaders(req, { allowCamera: true }),
        ...extraHeaders,
      });
      fs.createReadStream(JSQR_DIST_PATH).pipe(res);
    });
    return;
  }

  const filePath = path.resolve(PUBLIC_DIR, `.${normalized}`);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, {
      'Content-Type': 'text/plain; charset=utf-8',
      ...buildSecurityHeaders(req, { allowCamera: isPlayPath }),
      ...extraHeaders,
    });
    res.end('Forbidden');
    return;
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, {
        'Content-Type': 'text/plain; charset=utf-8',
        ...buildSecurityHeaders(req, { allowCamera: isPlayPath }),
        ...extraHeaders,
      });
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      ...buildSecurityHeaders(req, { allowCamera: isPlayPath }),
      ...extraHeaders,
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

export async function createAppServer({
  store: customStore = null,
  authRequired: customAuthRequired,
  rateLimitMax = Number(process.env.RATE_LIMIT_MAX) || 120,
  rateLimitWindowMs = 60_000,
  connectOnCreate = true,
  env = process.env,
  serviceModules,
  adminFetchImpl,
  adminTokenProvider,
} = {}) {
  const enabledModules = parseServiceModules(
    serviceModules !== undefined ? serviceModules : env?.SERVICE_MODULES
  );

  let store;
  if (customStore) {
    store = customStore;
  } else {
    const { createFirestoreStore } = await import('./db/firestore.mjs');
    store = createFirestoreStore({
      projectId: env.GOOGLE_CLOUD_PROJECT || env.FIREBASE_PROJECT_ID,
    });
  }

  const authRequired =
    typeof customAuthRequired === 'boolean' ? customAuthRequired : true;
  const allowEmailPasswordAuth =
    String(env.ALLOW_EMAIL_PASSWORD_AUTH || '').trim().toLowerCase() === 'true';
  const allowedOrigins = getAllowedOrigins();
  const checkRateLimit = createRateLimiter({ max: rateLimitMax, windowMs: rateLimitWindowMs });
  const ownerEmails = new Set(parseOwnerEmailsFromEnv(env));
  const playerAllowedEmails = new Set(parsePlayerAllowedEmailsFromEnv(env));
  const adminNoIndexHeaders = { 'X-Robots-Tag': 'noindex, nofollow' };
  const unavailableMsg = 'Firestore no disponible';

  if (connectOnCreate && typeof store.connect === 'function') {
    await store.connect();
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

  const guards = createPortalAuthGuards({
    store,
    authRequired,
    allowEmailPasswordAuth,
    ownerEmails,
    playerAllowedEmails,
    workspaceRoles: WORKSPACE_ROLES,
    adminRoles: ADMIN_ROLES,
    sendJson,
    extractBearerToken,
    auditLog,
    adminNoIndexHeaders,
  });

  const adminModule = enabledModules.has('admin')
    ? createAdminModule({
        store,
        env,
        ownerEmails,
        requireAdmin: guards.requireAdmin,
        auditLog,
        sendJson,
        isJsonContentType,
        readJsonBody,
        sanitizeHttpsUrl,
        unavailableMsg,
        adminNoIndexHeaders,
        adminFetchImpl,
        adminTokenProvider,
      })
    : null;

  const storeModule = enabledModules.has('store')
    ? createStoreModule({
        store,
        env,
        requireUser: guards.requireStoreUser,
        ensureAccountNotSuspended: guards.ensureAccountNotSuspended,
        resolveWorkspaceAccess: guards.resolveWorkspaceAccess,
        sendJson,
        isJsonContentType,
        readJsonBody,
        sanitizeHttpsUrl,
        unavailableMsg,
      })
    : null;

  const playerModule = enabledModules.has('player')
    ? createPlayerModule({
        store,
        sendJson,
        requirePlayer: guards.requirePlayer,
        isJsonContentType,
        readJsonBody,
        authEnabled: true,
        unavailableMsg,
      })
    : null;

  const modules = [adminModule, playerModule, storeModule].filter(Boolean);
  const authPortalEnabled =
    enabledModules.has('store') || enabledModules.has('admin') || enabledModules.has('player');

  const server = http.createServer(async (req, res) => {
    const corsHeaders = buildCorsHeaders(req, allowedOrigins);
    try {
      const safeReqUrl = String(req.url || '/').replace(/^\/+/, '/');
      const rawUrlPath = safeReqUrl.split('?')[0].split('#')[0];
      let decodedRawPath;
      try {
        decodedRawPath = decodeURIComponent(rawUrlPath);
      } catch {
        res.writeHead(400, {
          'Content-Type': 'text/plain; charset=utf-8',
          ...buildSecurityHeaders(req),
        });
        res.end('Bad request');
        return;
      }

      const url = new URL(safeReqUrl, `http://${req.headers.host || 'localhost'}`);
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
              firestore: connected,
              backend: 'firestore',
              authRequired,
              mode: connected ? 'firestore' : 'unavailable',
              modules: {
                store: enabledModules.has('store') ? PORTAL_MANIFEST.store.status : 'disabled',
                admin: enabledModules.has('admin') ? PORTAL_MANIFEST.admin.status : 'disabled',
                player: enabledModules.has('player') ? PORTAL_MANIFEST.player.status : 'disabled',
              },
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
              backend: 'firestore',
              authRequired,
              allowEmailPasswordAuth,
              firebase: authPortalEnabled ? getPublicFirebaseConfig(env) : null,
            },
            { corsHeaders }
          );
          return;
        }

        for (const mod of modules) {
          const handled = await mod.handle(req, res, url, pathname, corsHeaders);
          if (handled) return;
        }

        sendJson(req, res, 404, { ok: false, error: 'Endpoint no encontrado' }, { corsHeaders });
        return;
      }

      if (req.method === 'GET') {
        const rawSegments = decodedRawPath.split('/').filter(Boolean);
        if (rawSegments.some((seg) => seg.startsWith('.') || seg === '..')) {
          res.writeHead(403, {
            'Content-Type': 'text/plain; charset=utf-8',
            ...buildSecurityHeaders(req),
          });
          res.end('Forbidden');
          return;
        }
        serveStatic(req, pathname, res, enabledModules);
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
    if (typeof store.close === 'function') {
      await store.close();
    }
  }

  return {
    server,
    store,
    close,
    enabledModules: Array.from(enabledModules),
    modules: {
      admin: adminModule,
      store: storeModule,
      player: playerModule,
    },
  };
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const { server, store, close } = await createAppServer();
  server.listen(PORT, HOST, () => {
    const mode = store.isConnected() ? `firestore (${store.getDbName()})` : 'unavailable';
    console.log(`TopCut listening on http://${HOST}:${PORT} [${mode}]`);
  });

  const shutdown = async () => {
    await close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
