import * as calc from '../public/calc.mjs';
import { SALT_SCORES_SNAPSHOT } from '../public/salt-scores.mjs';
import { WORKSPACE_ROLES, isValidEmail, normalizeEmail } from '../lib/admin-metrics.mjs';
import {
  DEFAULT_TOURNAMENT_PUBLIC_VISIBILITY,
  TOURNAMENT_STATUSES,
  TOURNAMENT_VISIBILITY_KEYS,
  normalizeTournamentPublicVisibility,
  normalizeTournamentRules,
  sanitizeAwardedPrizes,
  sanitizePublicOrganizerName,
  sanitizePublicPrize,
} from '../lib/tournament-privacy.mjs';
import {
  computePublicVerificationMeta,
  computeVerificationProgressPct,
} from '../lib/store-verification.mjs';
import { buildJoinQrPayload, buildJoinQrSvg } from '../lib/join-codes.mjs';
import { defaultOrgIdForUser } from '../db/firestore/collections.mjs';
import {
  META_STAPLES_SNAPSHOT,
  MTGTOP8_FORMATS,
  extractMtgTop8MetaId,
  parseMtgTop8TopCardsHtml,
} from '../public/meta-staples.mjs';

const MAX_PRIZES_ITEMS = 100;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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

function sanitizeTournamentPayload(body = {}, sanitizeHttpsUrl) {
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

/**
 * Store Operator API module (tournaments, insights, profile, account IAM, card data).
 * Admin privileges never grant extra access inside this module.
 */
export function createStoreModule({
  store,
  env = process.env,
  fetchImpl,
  requireUser,
  ensureAccountNotSuspended,
  resolveWorkspaceAccess,
  sendJson,
  isJsonContentType,
  readJsonBody,
  sanitizeHttpsUrl,
  unavailableMsg,
}) {
  function handles(pathname) {
    return (
      pathname === '/api/salt-scores' ||
      pathname === '/api/meta-staples' ||
      pathname === '/api/profile' ||
      pathname === '/api/account/workspaces' ||
      pathname === '/api/account/organization' ||
      pathname === '/api/account/organization/slug-check' ||
      pathname === '/api/account/store-players' ||
      pathname === '/api/account/members' ||
      pathname.startsWith('/api/account/members/') ||
      pathname === '/api/store' ||
      pathname.startsWith('/api/store/') ||
      pathname === '/api/tournaments' ||
      pathname.startsWith('/api/tournaments/') ||
      pathname === '/api/insights'
    );
  }

  async function buildOrganizationView(ws, user, org, storeDoc) {
    const verifyMeta = computePublicVerificationMeta({
      ...(org || {}),
      storeId: storeDoc?.id || org?.storeId || null,
      type: storeDoc ? 'store' : org?.type || 'organizer',
      verificationLevel: storeDoc?.verificationLevel || org?.verificationLevel || 'unverified',
    });
    const progressPct = computeVerificationProgressPct(storeDoc);
    return {
      organizationId: ws.organizationId,
      slug: org?.slug || null,
      listed: Boolean(org?.listed),
      allowInPublicDirectory: org?.allowInPublicDirectory !== false,
      name: sanitizePublicOrganizerName(org?.name || (!ws.isShared ? user.displayName : ''), 'Mi espacio'),
      type: storeDoc ? 'store' : org?.type || 'organizer',
      storeId: storeDoc?.id || org?.storeId || null,
      storeActivated: Boolean(storeDoc),
      verificationLevel: verifyMeta.verificationLevel,
      verificationTier: verifyMeta.verificationTier,
      verificationBadgeLabel: verifyMeta.verificationBadgeLabel,
      verificationProgressPct: progressPct,
      city: org?.city || '',
      country: org?.country || '',
      zoneCode: org?.zoneCode || '',
      description: org?.description || '',
      logoUrl: org?.logoUrl || '',
      currency: org?.currency || 'eur',
      defaultPublicVisibility: normalizeTournamentPublicVisibility(
        org?.defaultPublicVisibility,
        DEFAULT_TOURNAMENT_PUBLIC_VISIBILITY
      ),
      workspaceRole: ws.role,
    };
  }

  async function handle(req, res, url, pathname, corsHeaders) {
    if (!handles(pathname)) return false;

    if (req.method === 'GET' && pathname === '/api/salt-scores') {
      const items = await getSaltScores();
      sendJson(
        req,
        res,
        200,
        { ok: true, items },
        { corsHeaders, extraHeaders: { 'Cache-Control': 'public, max-age=3600' } }
      );
      return true;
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
        return true;
      }
      const data = await getMetaStaples(fmt);
      sendJson(
        req,
        res,
        200,
        { ok: true, ...data },
        { corsHeaders, extraHeaders: { 'Cache-Control': 'public, max-age=3600' } }
      );
      return true;
    }

    if (pathname === '/api/profile') {
      if (!store.getUserProfile) {
        sendJson(req, res, 404, { ok: false, error: 'Perfil no disponible' }, { corsHeaders });
        return true;
      }
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: 'Firestore no disponible' }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      if (req.method === 'GET') {
        const profile = await store.getUserProfile(user.uid);
        sendJson(req, res, 200, { ok: true, profile }, { corsHeaders });
        return true;
      }
      if (req.method === 'PUT') {
        if (!isJsonContentType(req)) {
          sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders });
          return true;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
            corsHeaders,
            extraHeaders: err.statusCode === 413 ? { Connection: 'close' } : {},
          });
          return true;
        }
        const profile = await store.upsertUserProfile(user.uid, {
          displayName: user.displayName || body.displayName,
          email: user.email || body.email,
          preferences: body.preferences,
        });
        sendJson(req, res, 200, { ok: true, profile }, { corsHeaders });
        return true;
      }
      return false;
    }

    if (req.method === 'GET' && pathname === '/api/account/workspaces') {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      let workspaces;
      if (typeof store.listOrganizationsForUser === 'function') {
        workspaces = await store.listOrganizationsForUser({
          uid: user.uid,
          email: user.email,
          emailVerified: user.emailVerified,
          displayName: user.displayName,
        });
      } else {
        workspaces = [
          {
            organizationId: defaultOrgIdForUser(user.uid),
            name: user.displayName || user.email || 'Mi cuenta',
            type: 'store',
            ownerUid: user.uid,
            ownerEmail: user.email || '',
            ownerName: user.displayName || user.email || 'Mi cuenta',
            role: 'owner',
            isOwn: true,
          },
        ];
      }
      sendJson(req, res, 200, { ok: true, workspaces }, { corsHeaders });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/account/organization/slug-check') {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'read' });
      if (!ws) return true;
      if (typeof store.checkOrganizationSlugAvailability !== 'function') {
        sendJson(req, res, 404, { ok: false, error: 'Comprobación de slug no disponible' }, { corsHeaders });
        return true;
      }
      const rawSlug = url.searchParams.get('slug') || '';
      const rawName = url.searchParams.get('name') || '';
      const result = await store.checkOrganizationSlugAvailability(rawSlug, {
        organizationId: ws.organizationId,
      });
      let suggestedSlug = '';
      if (result.valid && !result.available && typeof store.suggestUniqueOrganizationSlug === 'function') {
        suggestedSlug = await store.suggestUniqueOrganizationSlug({
          name: rawName || result.slug,
          email: user.email || '',
          organizationId: ws.organizationId,
          isStore: false,
        });
      }
      sendJson(
        req,
        res,
        200,
        { ok: true, ...result, ...(suggestedSlug ? { suggestedSlug } : {}) },
        { corsHeaders }
      );
      return true;
    }

    if (pathname === '/api/account/organization') {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      if (req.method === 'GET') {
        const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'read' });
        if (!ws) return true;
        const org =
          typeof store.getOrganization === 'function'
            ? await store.getOrganization(ws.organizationId)
            : null;
        const storeDoc =
          typeof store.getStoreByOrganizationId === 'function'
            ? await store.getStoreByOrganizationId(ws.organizationId)
            : null;
        const latestVerificationRequest =
          storeDoc && typeof store.getLatestVerificationRequestForStore === 'function'
            ? await store.getLatestVerificationRequestForStore(storeDoc.id)
            : null;
        const organization = await buildOrganizationView(ws, user, org, storeDoc);
        if (!organization.slug && typeof store.suggestUniqueOrganizationSlug === 'function') {
          organization.suggestedSlug = await store.suggestUniqueOrganizationSlug({
            name: org?.name || (!ws.isShared ? user.displayName : ''),
            email: (!ws.isShared ? user.email : org?.ownerEmail) || '',
            organizationId: ws.organizationId,
            isStore: Boolean(storeDoc),
          });
        }
        const storeView = storeDoc
          ? {
              ...storeDoc,
              progressPct: organization.verificationProgressPct,
              verificationBadgeLabel: organization.verificationBadgeLabel,
              verificationTier: organization.verificationTier,
              latestVerificationRequest,
            }
          : null;
        sendJson(req, res, 200, { ok: true, organization, store: storeView }, { corsHeaders });
        return true;
      }
      if (req.method === 'PATCH') {
        const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'manage' });
        if (!ws) return true;
        const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
        if (!allowed) return true;
        if (typeof store.updateOrganizationProfile !== 'function') {
          sendJson(req, res, 404, { ok: false, error: 'Perfil de organización no disponible' }, { corsHeaders });
          return true;
        }
        if (!isJsonContentType(req)) {
          sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders });
          return true;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
            corsHeaders,
            extraHeaders: err.statusCode === 413 ? { Connection: 'close' } : {},
          });
          return true;
        }
        try {
          const updated = await store.updateOrganizationProfile(ws.organizationId, body, {
            ownerUid: ws.ownerUid || user.uid,
            ownerMeta: { email: user.email, displayName: user.displayName },
            sanitizeHttpsUrl,
          });
          const storeDoc =
            typeof store.getStoreByOrganizationId === 'function'
              ? await store.getStoreByOrganizationId(ws.organizationId)
              : null;
          const organization = await buildOrganizationView(ws, user, updated, storeDoc);
          sendJson(req, res, 200, { ok: true, organization }, { corsHeaders });
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders });
        }
        return true;
      }
      return false;
    }

    if (pathname === '/api/store' || pathname.startsWith('/api/store/')) {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;

      const parseStoreJsonBody = async () => {
        if (!isJsonContentType(req)) {
          sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders });
          return null;
        }
        try {
          return await readJsonBody(req);
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
            corsHeaders,
            extraHeaders: err.statusCode === 413 ? { Connection: 'close' } : {},
          });
          return null;
        }
      };

      if (req.method === 'POST' && pathname === '/api/store/activate') {
        const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'manage' });
        if (!ws) return true;
        const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
        if (!allowed) return true;
        if (typeof store.activateStoreForOrganization !== 'function') {
          sendJson(req, res, 404, { ok: false, error: 'Activación de tienda no disponible' }, { corsHeaders });
          return true;
        }
        const body = await parseStoreJsonBody();
        if (body === null) return true;
        try {
          const result = await store.activateStoreForOrganization({
            organizationId: ws.organizationId,
            ownerUid: ws.ownerUid || user.uid,
            ownerMeta: { email: user.email, displayName: user.displayName },
            name: body.name,
            address: body.address,
          });
          const organization = await buildOrganizationView(ws, user, result.organization, result.store);
          sendJson(
            req,
            res,
            201,
            {
              ok: true,
              store: {
                ...result.store,
                progressPct: result.progressPct,
                verificationBadgeLabel: organization.verificationBadgeLabel,
                verificationTier: organization.verificationTier,
              },
              organization,
              progressPct: result.progressPct,
            },
            { corsHeaders }
          );
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders });
        }
        return true;
      }

      if (req.method === 'PATCH' && pathname === '/api/store/profile') {
        const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'manage' });
        if (!ws) return true;
        const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
        if (!allowed) return true;
        if (typeof store.updateStoreProfile !== 'function') {
          sendJson(req, res, 404, { ok: false, error: 'Edición de tienda no disponible' }, { corsHeaders });
          return true;
        }
        const body = await parseStoreJsonBody();
        if (body === null) return true;
        try {
          const updatedStore = await store.updateStoreProfile({
            organizationId: ws.organizationId,
            ...(body.name !== undefined ? { name: body.name } : {}),
            ...(body.address !== undefined ? { address: body.address } : {}),
            ...(body.allowInPublicDirectory !== undefined
              ? { allowInPublicDirectory: body.allowInPublicDirectory }
              : {}),
          });
          const meta = computePublicVerificationMeta({ ...updatedStore, type: 'store', storeId: updatedStore.id });
          sendJson(
            req,
            res,
            200,
            {
              ok: true,
              store: {
                ...updatedStore,
                progressPct: computeVerificationProgressPct(updatedStore),
                verificationBadgeLabel: meta.verificationBadgeLabel,
                verificationTier: meta.verificationTier,
              },
            },
            { corsHeaders }
          );
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders });
        }
        return true;
      }

      if (req.method === 'GET' && pathname === '/api/store/verification') {
        const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'read' });
        if (!ws) return true;
        const storeDoc =
          typeof store.getStoreByOrganizationId === 'function'
            ? await store.getStoreByOrganizationId(ws.organizationId)
            : null;
        if (!storeDoc) {
          sendJson(req, res, 200, { ok: true, store: null, progressPct: 0, latestRequest: null }, { corsHeaders });
          return true;
        }
        const latestRequest =
          typeof store.getLatestVerificationRequestForStore === 'function'
            ? await store.getLatestVerificationRequestForStore(storeDoc.id)
            : null;
        const meta = computePublicVerificationMeta({ ...storeDoc, type: 'store', storeId: storeDoc.id });
        const progressPct = computeVerificationProgressPct(storeDoc);
        sendJson(
          req,
          res,
          200,
          {
            ok: true,
            store: {
              ...storeDoc,
              progressPct,
              verificationBadgeLabel: meta.verificationBadgeLabel,
              verificationTier: meta.verificationTier,
            },
            progressPct,
            latestRequest,
          },
          { corsHeaders }
        );
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/store/verification/google-phone/request') {
        const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'manage' });
        if (!ws) return true;
        const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
        if (!allowed) return true;
        const body = await parseStoreJsonBody();
        if (body === null) return true;
        try {
          const result = await store.requestGooglePhoneVerification({
            organizationId: ws.organizationId,
            ownerUid: ws.ownerUid || user.uid,
            phone: body.phone,
            googleMapsUrl: body.googleMapsUrl || '',
            env,
            fetchImpl,
          });
          sendJson(req, res, 201, { ok: true, ...result }, { corsHeaders });
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders });
        }
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/store/verification/google-phone/confirm') {
        const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'manage' });
        if (!ws) return true;
        const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
        if (!allowed) return true;
        const body = await parseStoreJsonBody();
        if (body === null) return true;
        try {
          const result = await store.confirmVerificationCode({
            organizationId: ws.organizationId,
            requestId: body.requestId,
            code: body.code,
            expectedMethod: 'google_phone',
          });
          sendJson(req, res, 200, { ok: true, ...result }, { corsHeaders });
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders });
        }
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/store/verification/domain-email/request') {
        const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'manage' });
        if (!ws) return true;
        const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
        if (!allowed) return true;
        const body = await parseStoreJsonBody();
        if (body === null) return true;
        try {
          const result = await store.requestDomainEmailVerification({
            organizationId: ws.organizationId,
            ownerUid: ws.ownerUid || user.uid,
            websiteUrl: body.websiteUrl,
            email: body.email,
            env,
            fetchImpl,
          });
          sendJson(req, res, 201, { ok: true, ...result }, { corsHeaders });
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders });
        }
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/store/verification/domain-email/confirm') {
        const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'manage' });
        if (!ws) return true;
        const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
        if (!allowed) return true;
        const body = await parseStoreJsonBody();
        if (body === null) return true;
        try {
          const result = await store.confirmVerificationCode({
            organizationId: ws.organizationId,
            requestId: body.requestId,
            code: body.code,
            expectedMethod: 'domain_email',
          });
          sendJson(req, res, 200, { ok: true, ...result }, { corsHeaders });
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders });
        }
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/store/verification/social-dm/start') {
        const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'manage' });
        if (!ws) return true;
        const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
        if (!allowed) return true;
        const body = await parseStoreJsonBody();
        if (body === null) return true;
        try {
          const result = await store.startSocialDmVerification({
            organizationId: ws.organizationId,
            ownerUid: ws.ownerUid || user.uid,
            platform: body.platform || 'instagram',
            handle: body.handle || '',
          });
          sendJson(req, res, 201, { ok: true, ...result }, { corsHeaders });
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders });
        }
        return true;
      }

      if (req.method === 'POST' && pathname === '/api/store/verification/social-dm/submit') {
        const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'manage' });
        if (!ws) return true;
        const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
        if (!allowed) return true;
        const body = await parseStoreJsonBody();
        if (body === null) return true;
        try {
          const result = await store.submitSocialDmVerification({
            organizationId: ws.organizationId,
            requestId: body.requestId,
            platform: body.platform,
            handle: body.handle,
          });
          sendJson(req, res, 200, { ok: true, ...result }, { corsHeaders });
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders });
        }
        return true;
      }

      return false;
    }

    if (pathname === '/api/account/members') {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      if (typeof store.listOrganizationMembers !== 'function') {
        sendJson(req, res, 404, { ok: false, error: 'IAM no disponible' }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      if (req.method === 'GET') {
        const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'read' });
        if (!ws) return true;
        const members = await store.listOrganizationMembers(ws.organizationId);
        sendJson(req, res, 200, { ok: true, organizationId: ws.organizationId, members }, { corsHeaders });
        return true;
      }
      if (req.method === 'POST') {
        const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'manage' });
        if (!ws) return true;
        if (!isJsonContentType(req)) {
          sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders });
          return true;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
            corsHeaders,
            extraHeaders: err.statusCode === 413 ? { Connection: 'close' } : {},
          });
          return true;
        }
        const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
        if (!allowed) return true;
        const email = normalizeEmail(body.email);
        if (!isValidEmail(email)) {
          sendJson(req, res, 400, { ok: false, error: 'Introduce un correo de Google válido' }, { corsHeaders });
          return true;
        }
        if (user.email && email === user.email) {
          sendJson(req, res, 400, { ok: false, error: 'Ya eres el propietario de esta organización' }, { corsHeaders });
          return true;
        }
        const rawRole = body.role === undefined || body.role === null || body.role === '' ? 'viewer' : String(body.role);
        if (!WORKSPACE_ROLES.includes(rawRole)) {
          sendJson(req, res, 400, { ok: false, error: `Rol inválido. Valores permitidos: ${WORKSPACE_ROLES.join(', ')}` }, { corsHeaders });
          return true;
        }
        const member = await store.addOrganizationMember(ws.organizationId, {
          email,
          role: rawRole,
          displayName: String(body.displayName || '').trim().slice(0, 100),
          invitedBy: user.email || user.uid,
          ownerUid: ws.ownerUid || user.uid,
          ownerMeta: { email: user.email, displayName: user.displayName },
        });
        sendJson(req, res, 201, { ok: true, member }, { corsHeaders });
        return true;
      }
      return false;
    }

    const memberMatch = pathname.match(/^\/api\/account\/members\/([^/]+)$/);
    if (memberMatch) {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      if (typeof store.updateOrganizationMemberRole !== 'function') {
        sendJson(req, res, 404, { ok: false, error: 'IAM no disponible' }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'manage' });
      if (!ws) return true;
      const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
      if (!allowed) return true;
      const memberId = memberMatch[1];
      if (req.method === 'PATCH') {
        if (!isJsonContentType(req)) {
          sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders });
          return true;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
            corsHeaders,
            extraHeaders: err.statusCode === 413 ? { Connection: 'close' } : {},
          });
          return true;
        }
        if (!WORKSPACE_ROLES.includes(String(body.role))) {
          sendJson(req, res, 400, { ok: false, error: 'Rol inválido' }, { corsHeaders });
          return true;
        }
        const member = await store.updateOrganizationMemberRole(ws.organizationId, memberId, String(body.role));
        if (!member) {
          sendJson(req, res, 404, { ok: false, error: 'Acceso no encontrado' }, { corsHeaders });
          return true;
        }
        sendJson(req, res, 200, { ok: true, member }, { corsHeaders });
        return true;
      }
      if (req.method === 'DELETE') {
        const deleted = await store.removeOrganizationMember(ws.organizationId, memberId);
        if (!deleted) {
          sendJson(req, res, 404, { ok: false, error: 'Acceso no encontrado' }, { corsHeaders });
          return true;
        }
        sendJson(req, res, 200, { ok: true }, { corsHeaders });
        return true;
      }
      return false;
    }

    if (req.method === 'GET' && pathname === '/api/tournaments') {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'read' });
      if (!ws) return true;
      const items = await store.listTournaments(
        {
          format: url.searchParams.get('format') || undefined,
          eventType: url.searchParams.get('eventType') || undefined,
          status: url.searchParams.get('status') || undefined,
          currency: url.searchParams.get('currency') || undefined,
          from: url.searchParams.get('from') || undefined,
          to: url.searchParams.get('to') || undefined,
          q: url.searchParams.get('q') || undefined,
          limit: url.searchParams.get('limit') || 200,
        },
        { organizationId: ws.organizationId, uid: user.uid }
      );
      sendJson(
        req,
        res,
        200,
        {
          ok: true,
          source: 'firestore',
          organizationId: ws.organizationId,
          workspaceRole: ws.role,
          items,
        },
        { corsHeaders }
      );
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/tournaments') {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'write' });
      if (!ws) return true;
      const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
      if (!allowed) return true;
      if (!isJsonContentType(req)) {
        sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders });
        return true;
      }
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
          corsHeaders,
          extraHeaders: err.statusCode === 413 ? { Connection: 'close' } : {},
        });
        return true;
      }
      let initialStatus = 'draft';
      if (body.status !== undefined && body.status !== null && String(body.status).trim() !== '') {
        const candidate = String(body.status).trim().toLowerCase();
        if (!TOURNAMENT_STATUSES.includes(candidate)) {
          sendJson(
            req,
            res,
            400,
            { ok: false, error: `Estado inválido. Valores permitidos: ${TOURNAMENT_STATUSES.join(', ')}` },
            { corsHeaders }
          );
          return true;
        }
        initialStatus = candidate;
      }
      let validatedVisibility;
      if (body.publicVisibility !== undefined) {
        if (
          !body.publicVisibility ||
          typeof body.publicVisibility !== 'object' ||
          Array.isArray(body.publicVisibility)
        ) {
          sendJson(req, res, 400, { ok: false, error: 'publicVisibility debe ser un objeto' }, { corsHeaders });
          return true;
        }
        validatedVisibility = {};
        for (const key of TOURNAMENT_VISIBILITY_KEYS) {
          if (key in body.publicVisibility) {
            if (typeof body.publicVisibility[key] !== 'boolean') {
              sendJson(
                req,
                res,
                400,
                { ok: false, error: `publicVisibility.${key} debe ser booleano` },
                { corsHeaders }
              );
              return true;
            }
            validatedVisibility[key] = body.publicVisibility[key];
          }
        }
      }
      let validatedRules;
      if (body.tournamentRules !== undefined) {
        try {
          validatedRules = normalizeTournamentRules(
            body.tournamentRules,
            body.format || body.config?.format || 'commander',
            { strict: true }
          );
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders });
          return true;
        }
      }
      const cleanBody = sanitizeTournamentPayload(body, sanitizeHttpsUrl);
      const record =
        typeof calc.buildTournamentRecord === 'function'
          ? calc.buildTournamentRecord(cleanBody)
          : fallbackNormalizeTournament(cleanBody);
      delete record.uid;
      delete record._id;
      delete record.id;
      if (validatedVisibility) {
        record.publicVisibility = validatedVisibility;
      }
      if (validatedRules) {
        record.tournamentRules = validatedRules;
      }
      const ownerMeta = !ws.isShared
        ? { email: user.email, displayName: user.displayName }
        : undefined;
      const item = await store.insertTournament(record, {
        organizationId: ws.organizationId,
        uid: user.uid,
        status: initialStatus,
        ownerMeta,
      });
      sendJson(req, res, 201, { ok: true, item }, { corsHeaders });
      return true;
    }

    const visibilityMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/visibility$/);
    if (req.method === 'PATCH' && visibilityMatch) {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'write' });
      if (!ws) return true;
      const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
      if (!allowed) return true;
      if (typeof store.updateTournamentPublicVisibility !== 'function') {
        sendJson(req, res, 404, { ok: false, error: 'Visibilidad pública no disponible' }, { corsHeaders });
        return true;
      }
      if (!isJsonContentType(req)) {
        sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders });
        return true;
      }
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
          corsHeaders,
          extraHeaders: err.statusCode === 413 ? { Connection: 'close' } : {},
        });
        return true;
      }
      const patch = {};
      for (const key of TOURNAMENT_VISIBILITY_KEYS) {
        if (key in body) {
          if (typeof body[key] !== 'boolean') {
            sendJson(req, res, 400, { ok: false, error: `El campo ${key} debe ser booleano` }, { corsHeaders });
            return true;
          }
          patch[key] = body[key];
        }
      }
      if (Object.keys(patch).length === 0) {
        sendJson(
          req,
          res,
          400,
          { ok: false, error: `Debes enviar al menos una opción de visibilidad: ${TOURNAMENT_VISIBILITY_KEYS.join(', ')}` },
          { corsHeaders }
        );
        return true;
      }
      try {
        const item = await store.updateTournamentPublicVisibility(visibilityMatch[1], patch, {
          organizationId: ws.organizationId,
        });
        if (!item) {
          sendJson(req, res, 404, { ok: false, error: 'Torneo no encontrado' }, { corsHeaders });
          return true;
        }
        sendJson(req, res, 200, { ok: true, item }, { corsHeaders });
      } catch (err) {
        sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders });
      }
      return true;
    }

    const statusMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/status$/);
    if (req.method === 'PATCH' && statusMatch) {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'write' });
      if (!ws) return true;
      const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
      if (!allowed) return true;
      if (!isJsonContentType(req)) {
        sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders });
        return true;
      }
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
          corsHeaders,
          extraHeaders: err.statusCode === 413 ? { Connection: 'close' } : {},
        });
        return true;
      }
      const nextStatus = String(body.status || '').trim().toLowerCase();
      if (!TOURNAMENT_STATUSES.includes(nextStatus)) {
        sendJson(
          req,
          res,
          400,
          { ok: false, error: `Estado inválido. Valores permitidos: ${TOURNAMENT_STATUSES.join(', ')}` },
          { corsHeaders }
        );
        return true;
      }
      try {
        const item = await store.updateTournamentStatus(statusMatch[1], nextStatus, {
          organizationId: ws.organizationId,
          ...(body.currentRound !== undefined ? { currentRound: body.currentRound } : {}),
        });
        if (!item) {
          sendJson(req, res, 404, { ok: false, error: 'Torneo no encontrado' }, { corsHeaders });
          return true;
        }
        sendJson(req, res, 200, { ok: true, item }, { corsHeaders });
      } catch (err) {
        sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders });
      }
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/account/store-players') {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'read' });
      if (!ws) return true;
      if (typeof store.listStorePlayers !== 'function') {
        sendJson(req, res, 200, { ok: true, players: [] }, { corsHeaders });
        return true;
      }
      const players = await store.listStorePlayers(ws.organizationId);
      sendJson(req, res, 200, { ok: true, players }, { corsHeaders });
      return true;
    }

    const resolveRequestOrigin = (incomingReq) => {
      const host = String(incomingReq.headers.host || '').trim();
      if (!host) return '';
      const protoHeader = String(incomingReq.headers['x-forwarded-proto'] || '').split(',')[0].trim();
      const proto = protoHeader === 'https' || protoHeader === 'http'
        ? protoHeader
        : process.env.NODE_ENV === 'production'
          ? 'https'
          : 'http';
      return `${proto}://${host}`;
    };

    const qrRegenMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/qr\/regenerate$/);
    if (req.method === 'POST' && qrRegenMatch) {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'write' });
      if (!ws) return true;
      const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
      if (!allowed) return true;
      if (typeof store.regenerateTournamentJoinCode !== 'function') {
        sendJson(req, res, 404, { ok: false, error: 'Códigos QR no disponibles' }, { corsHeaders });
        return true;
      }
      try {
        const result = await store.regenerateTournamentJoinCode(qrRegenMatch[1], {
          organizationId: ws.organizationId,
        });
        if (!result) {
          sendJson(req, res, 404, { ok: false, error: 'Torneo no encontrado' }, { corsHeaders });
          return true;
        }
        const qrPayload = buildJoinQrPayload(result.joinCode, resolveRequestOrigin(req));
        const qrSvg = await buildJoinQrSvg(qrPayload);
        sendJson(
          req,
          res,
          200,
          {
            ok: true,
            tournamentId: result.tournament.id,
            name: result.tournament.name,
            status: result.tournament.status,
            joinCode: result.joinCode,
            joinCodeFormatted: result.joinCodeFormatted,
            qrPayload,
            qrSvg,
          },
          { corsHeaders }
        );
      } catch (err) {
        sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders });
      }
      return true;
    }

    const qrMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/qr$/);
    if (req.method === 'GET' && qrMatch) {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'read' });
      if (!ws) return true;
      if (typeof store.ensureTournamentJoinCode !== 'function') {
        sendJson(req, res, 404, { ok: false, error: 'Códigos QR no disponibles' }, { corsHeaders });
        return true;
      }
      try {
        const result = await store.ensureTournamentJoinCode(qrMatch[1], {
          organizationId: ws.organizationId,
        });
        if (!result) {
          sendJson(req, res, 404, { ok: false, error: 'Torneo no encontrado' }, { corsHeaders });
          return true;
        }
        const qrPayload = buildJoinQrPayload(result.joinCode, resolveRequestOrigin(req));
        const qrSvg = await buildJoinQrSvg(qrPayload);
        sendJson(
          req,
          res,
          200,
          {
            ok: true,
            tournamentId: result.tournament.id,
            name: result.tournament.name,
            status: result.tournament.status,
            joinCode: result.joinCode,
            joinCodeFormatted: result.joinCodeFormatted,
            qrPayload,
            qrSvg,
          },
          { corsHeaders }
        );
      } catch (err) {
        sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders });
      }
      return true;
    }

    const rulesMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/rules$/);
    if (req.method === 'PATCH' && rulesMatch) {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'write' });
      if (!ws) return true;
      const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
      if (!allowed) return true;
      if (typeof store.updateTournamentRules !== 'function') {
        sendJson(req, res, 404, { ok: false, error: 'Reglas de torneo no disponibles' }, { corsHeaders });
        return true;
      }
      if (!isJsonContentType(req)) {
        sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders });
        return true;
      }
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
          corsHeaders,
          extraHeaders: err.statusCode === 413 ? { Connection: 'close' } : {},
        });
        return true;
      }
      try {
        const item = await store.updateTournamentRules(rulesMatch[1], body, {
          organizationId: ws.organizationId,
        });
        if (!item) {
          sendJson(req, res, 404, { ok: false, error: 'Torneo no encontrado' }, { corsHeaders });
          return true;
        }
        sendJson(req, res, 200, { ok: true, item }, { corsHeaders });
      } catch (err) {
        sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders });
      }
      return true;
    }

    const regItemMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/registrations\/([^/]+)$/);
    if (regItemMatch) {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'write' });
      if (!ws) return true;
      const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
      if (!allowed) return true;

      if (req.method === 'PATCH') {
        if (typeof store.updateStaffRegistration !== 'function') {
          sendJson(req, res, 404, { ok: false, error: 'Inscripciones no disponibles' }, { corsHeaders });
          return true;
        }
        if (!isJsonContentType(req)) {
          sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders });
          return true;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
            corsHeaders,
            extraHeaders: err.statusCode === 413 ? { Connection: 'close' } : {},
          });
          return true;
        }
        try {
          const registration = await store.updateStaffRegistration(
            regItemMatch[1],
            regItemMatch[2],
            body,
            { organizationId: ws.organizationId }
          );
          if (!registration) {
            sendJson(req, res, 404, { ok: false, error: 'Inscripción no encontrada' }, { corsHeaders });
            return true;
          }
          sendJson(req, res, 200, { ok: true, registration }, { corsHeaders });
        } catch (err) {
          sendJson(
            req,
            res,
            err.statusCode || 400,
            { ok: false, error: err.message, ...(err.code ? { code: err.code } : {}) },
            { corsHeaders }
          );
        }
        return true;
      }

      if (req.method === 'DELETE') {
        if (typeof store.removeStaffRegistration !== 'function') {
          sendJson(req, res, 404, { ok: false, error: 'Inscripciones no disponibles' }, { corsHeaders });
          return true;
        }
        try {
          const result = await store.removeStaffRegistration(regItemMatch[1], regItemMatch[2], {
            organizationId: ws.organizationId,
          });
          if (!result) {
            sendJson(req, res, 404, { ok: false, error: 'Inscripción no encontrada' }, { corsHeaders });
            return true;
          }
          sendJson(req, res, 200, { ok: true, ...result }, { corsHeaders });
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders });
        }
        return true;
      }
      return false;
    }

    const regsMatch = pathname.match(/^\/api\/tournaments\/([^/]+)\/registrations$/);
    if (regsMatch) {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      if (req.method === 'GET') {
        const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'read' });
        if (!ws) return true;
        if (typeof store.listTournamentRegistrations !== 'function') {
          sendJson(req, res, 200, { ok: true, registrations: [] }, { corsHeaders });
          return true;
        }
        const registrations = await store.listTournamentRegistrations(regsMatch[1], {
          organizationId: ws.organizationId,
        });
        if (!registrations) {
          sendJson(req, res, 404, { ok: false, error: 'Torneo no encontrado' }, { corsHeaders });
          return true;
        }
        sendJson(req, res, 200, { ok: true, registrations }, { corsHeaders });
        return true;
      }
      if (req.method === 'POST') {
        const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'write' });
        if (!ws) return true;
        const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
        if (!allowed) return true;
        if (typeof store.addStaffRegistration !== 'function') {
          sendJson(req, res, 404, { ok: false, error: 'Inscripciones no disponibles' }, { corsHeaders });
          return true;
        }
        if (!isJsonContentType(req)) {
          sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders });
          return true;
        }
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
            corsHeaders,
            extraHeaders: err.statusCode === 413 ? { Connection: 'close' } : {},
          });
          return true;
        }
        try {
          const result = await store.addStaffRegistration(regsMatch[1], {
            organizationId: ws.organizationId,
            playerUid: body.playerUid || '',
            email: body.email || '',
            displayName: body.displayName || '',
            paid: Boolean(body.paid),
            checkedIn: Boolean(body.checkedIn),
          });
          if (!result) {
            sendJson(req, res, 404, { ok: false, error: 'Torneo no encontrado' }, { corsHeaders });
            return true;
          }
          sendJson(req, res, result.alreadyJoined ? 200 : 201, { ok: true, ...result }, { corsHeaders });
        } catch (err) {
          sendJson(
            req,
            res,
            err.statusCode || 400,
            { ok: false, error: err.message, ...(err.code ? { code: err.code } : {}) },
            { corsHeaders }
          );
        }
        return true;
      }
      return false;
    }

    const getOneMatch = pathname.match(/^\/api\/tournaments\/([^/]+)$/);
    if (req.method === 'GET' && getOneMatch) {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'read' });
      if (!ws) return true;
      if (typeof store.getTournamentById !== 'function') {
        sendJson(req, res, 404, { ok: false, error: 'Torneo no encontrado' }, { corsHeaders });
        return true;
      }
      const item = await store.getTournamentById(getOneMatch[1], { organizationId: ws.organizationId });
      if (!item) {
        sendJson(req, res, 404, { ok: false, error: 'Torneo no encontrado' }, { corsHeaders });
        return true;
      }
      sendJson(req, res, 200, { ok: true, item }, { corsHeaders });
      return true;
    }

    const patchOneMatch = pathname.match(/^\/api\/tournaments\/([^/]+)$/);
    if (req.method === 'PATCH' && patchOneMatch) {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'write' });
      if (!ws) return true;
      const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
      if (!allowed) return true;
      if (typeof store.updateTournament !== 'function') {
        sendJson(req, res, 404, { ok: false, error: 'Actualización de torneos no disponible' }, { corsHeaders });
        return true;
      }
      if (!isJsonContentType(req)) {
        sendJson(req, res, 415, { ok: false, error: 'Content-Type debe ser application/json' }, { corsHeaders });
        return true;
      }
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, {
          corsHeaders,
          extraHeaders: err.statusCode === 413 ? { Connection: 'close' } : {},
        });
        return true;
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        sendJson(req, res, 400, { ok: false, error: 'Payload inválido' }, { corsHeaders });
        return true;
      }

      const existing = await store.getTournamentById(patchOneMatch[1], {
        organizationId: ws.organizationId,
      });
      if (!existing) {
        sendJson(req, res, 404, { ok: false, error: 'Torneo no encontrado' }, { corsHeaders });
        return true;
      }

      const hasAwardedPrizes = 'awardedPrizes' in body;
      const CORE_KEYS = [
        'name',
        'playedAt',
        'format',
        'eventType',
        'entryFee',
        'capacity',
        'plannedPlayers',
        'actualPlayers',
        'currency',
        'prizes',
        'config',
        'notes',
        'tags',
      ];
      const hasCoreEdit = CORE_KEYS.some((k) => k in body);
      if (!hasAwardedPrizes && !hasCoreEdit) {
        sendJson(req, res, 400, { ok: false, error: 'No hay cambios válidos para aplicar.' }, { corsHeaders });
        return true;
      }

      if (hasCoreEdit && existing.status === 'closed') {
        sendJson(
          req,
          res,
          400,
          { ok: false, error: 'No se puede editar la entrada ni los premios de un torneo cerrado.' },
          { corsHeaders }
        );
        return true;
      }

      const eventPatch = {};
      let financialPatch = null;

      if (hasAwardedPrizes) {
        if (!Array.isArray(body.awardedPrizes)) {
          sendJson(req, res, 400, { ok: false, error: 'awardedPrizes debe ser una lista.' }, { corsHeaders });
          return true;
        }
        eventPatch.awardedPrizes = sanitizeAwardedPrizes(body.awardedPrizes);
      }

      if (hasCoreEdit) {
        let nextEntryFee;
        if ('entryFee' in body) {
          const parsedEntry = Number(body.entryFee);
          if (!Number.isFinite(parsedEntry) || parsedEntry < 0) {
            sendJson(req, res, 400, { ok: false, error: 'entryFee debe ser un número mayor o igual a 0.' }, { corsHeaders });
            return true;
          }
          nextEntryFee = Math.round(parsedEntry * 100) / 100;
        }

        const baseConfig =
          existing.config && typeof existing.config === 'object' ? { ...existing.config } : {};
        const incomingConfig =
          body.config && typeof body.config === 'object' && !Array.isArray(body.config)
            ? body.config
            : null;
        const mergedConfig = incomingConfig ? { ...baseConfig, ...incomingConfig } : baseConfig;

        let nextPlanned = existing.plannedPlayers ?? existing.capacity ?? mergedConfig.players ?? 0;
        if ('capacity' in body || 'plannedPlayers' in body) {
          const rawCap = 'capacity' in body ? body.capacity : body.plannedPlayers;
          const parsedCap = Math.trunc(Number(rawCap));
          if (!Number.isFinite(parsedCap) || parsedCap < 0 || parsedCap > 2000) {
            sendJson(req, res, 400, { ok: false, error: 'capacity debe ser un entero entre 0 y 2000.' }, { corsHeaders });
            return true;
          }
          nextPlanned = parsedCap;
        } else if (incomingConfig && incomingConfig.players !== undefined) {
          nextPlanned = Math.max(0, Math.trunc(Number(incomingConfig.players) || 0));
        }

        let nextActual = existing.actualPlayers ?? nextPlanned;
        if ('actualPlayers' in body) {
          const parsedAct = Math.trunc(Number(body.actualPlayers));
          if (!Number.isFinite(parsedAct) || parsedAct < 0 || parsedAct > 2000) {
            sendJson(req, res, 400, { ok: false, error: 'actualPlayers debe ser un entero entre 0 y 2000.' }, { corsHeaders });
            return true;
          }
          nextActual = parsedAct;
        } else if ('capacity' in body || 'plannedPlayers' in body) {
          nextActual = nextPlanned;
        } else if (incomingConfig && incomingConfig.players !== undefined) {
          nextActual = Math.max(0, Math.trunc(Number(incomingConfig.players) || 0));
        }

        if (nextEntryFee !== undefined) {
          mergedConfig.profitMode = 'entry';
          mergedConfig.fixedEntryFee = nextEntryFee;
        }

        const hasPrizesEdit =
          Array.isArray(incomingConfig?.prizes) || Array.isArray(body.prizes);
        if (Array.isArray(incomingConfig?.prizes)) {
          mergedConfig.prizes = incomingConfig.prizes;
        } else if (Array.isArray(body.prizes)) {
          mergedConfig.prizes = body.prizes;
        }

        const mergedPayload = sanitizeTournamentPayload(
          {
            name: 'name' in body ? body.name : existing.name,
            playedAt: 'playedAt' in body ? body.playedAt : existing.playedAt,
            format: 'format' in body ? body.format : existing.format,
            eventType: 'eventType' in body ? body.eventType : existing.eventType,
            currency: 'currency' in body ? body.currency : mergedConfig.currency || existing.currency,
            plannedPlayers: nextPlanned,
            actualPlayers: nextActual,
            tags: 'tags' in body ? body.tags : existing.tags,
            notes: 'notes' in body ? body.notes : existing.notes,
            config: {
              ...mergedConfig,
              currency: 'currency' in body ? body.currency : mergedConfig.currency || existing.currency,
              format: 'format' in body ? body.format : mergedConfig.format || existing.format,
              players: nextActual,
            },
          },
          sanitizeHttpsUrl
        );

        const record =
          typeof calc.buildTournamentRecord === 'function'
            ? calc.buildTournamentRecord(mergedPayload)
            : fallbackNormalizeTournament(mergedPayload);

        eventPatch.name = record.name;
        eventPatch.playedAt = record.playedAt;
        eventPatch.format = record.format;
        eventPatch.eventType = record.eventType;
        eventPatch.currency = record.currency;
        eventPatch.entryFee = record.metrics?.entryFee ?? nextEntryFee ?? 0;
        eventPatch.capacity = record.plannedPlayers;
        eventPatch.actualPlayers = record.actualPlayers;
        eventPatch.tags = record.tags;
        if (hasPrizesEdit) {
          eventPatch.publicPrizes = (record.config?.prizes || [])
            .map(sanitizePublicPrize)
            .filter(Boolean);
        }

        financialPatch = {
          currency: record.currency,
          plannedPlayers: record.plannedPlayers,
          actualPlayers: record.actualPlayers,
          notes: record.notes,
          config: record.config,
          metrics: record.metrics,
          totalRevenue: record.metrics?.actualRevenue ?? 0,
          totalCost: record.metrics?.totalCost ?? 0,
          netProfit: record.metrics?.netProfit ?? 0,
          savings: record.metrics?.acquisitionSavings ?? 0,
          deadStockCost: record.metrics?.deadStockLiquidatedCost ?? 0,
        };
      }

      try {
        const item = await store.updateTournament(
          patchOneMatch[1],
          { eventPatch, financialPatch },
          { organizationId: ws.organizationId }
        );
        if (!item) {
          sendJson(req, res, 404, { ok: false, error: 'Torneo no encontrado' }, { corsHeaders });
          return true;
        }
        sendJson(req, res, 200, { ok: true, item }, { corsHeaders });
      } catch (err) {
        sendJson(req, res, err.statusCode || 400, { ok: false, error: err.message }, { corsHeaders });
      }
      return true;
    }

    const deleteMatch = pathname.match(/^\/api\/tournaments\/([^/]+)$/);
    if (req.method === 'DELETE' && deleteMatch) {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'write' });
      if (!ws) return true;
      const allowed = await ensureAccountNotSuspended(req, res, ws.ownerUid || user.uid, corsHeaders);
      if (!allowed) return true;
      const id = deleteMatch[1];
      const deleted = await store.deleteTournament(id, { organizationId: ws.organizationId });
      if (!deleted) {
        sendJson(req, res, 404, { ok: false, error: 'Torneo no encontrado' }, { corsHeaders });
        return true;
      }
      sendJson(req, res, 200, { ok: true }, { corsHeaders });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/insights') {
      if (!store.isConnected()) {
        sendJson(req, res, 503, { ok: false, error: unavailableMsg }, { corsHeaders });
        return true;
      }
      const user = await requireUser(req, res, corsHeaders);
      if (!user) return true;
      const ws = await resolveWorkspaceAccess(req, res, user, corsHeaders, { requiredAccess: 'read' });
      if (!ws) return true;
      const currency = url.searchParams.get('currency') || 'eur';
      const format = url.searchParams.get('format') || undefined;
      const from = url.searchParams.get('from') || undefined;
      const to = url.searchParams.get('to') || undefined;

      const [items, summary] = await Promise.all([
        store.listTournaments({ format, from, to, limit: 500 }, { organizationId: ws.organizationId }),
        store.aggregateOrganizationSummary(
          { currency, format, from, to },
          { organizationId: ws.organizationId }
        ),
      ]);

      const insights =
        typeof calc.calcTemporalInsights === 'function'
          ? calc.calcTemporalInsights(items, currency)
          : null;

      sendJson(
        req,
        res,
        200,
        { ok: true, organizationId: ws.organizationId, workspaceRole: ws.role, summary, insights },
        { corsHeaders }
      );
      return true;
    }

    return false;
  }

  return {
    id: 'store',
    handles,
    handle,
  };
}
