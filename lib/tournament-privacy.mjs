import { computePublicVerificationMeta } from './store-verification.mjs';

export const TOURNAMENT_STATUSES = Object.freeze([
  'draft',
  'published',
  'in_progress',
  'closed',
]);

export const SCORING_MODES_1V1 = Object.freeze(['rcq_mtr', 'simplified_1v1']);
export const SCORING_MODES_POD4 = Object.freeze(['commander_custom', 'commander_simplified']);
export const ALL_SCORING_MODES = Object.freeze([...SCORING_MODES_1V1, ...SCORING_MODES_POD4]);

export function isPod4Format(format) {
  return String(format || '').trim().toLowerCase() === 'commander';
}

export const LIVE_STAGES = Object.freeze([
  'idle',
  'generating_pairings',
  'round_in_progress',
  'round_finished',
]);

export function defaultTournamentRulesForFormat(format = 'commander') {
  if (isPod4Format(format)) {
    return {
      scoringMode: 'commander_custom',
      points: { win: 5, draw: 1, loss: 0, bye: 5 },
      requireTableConfirmation: true,
      totalRounds: 0,
      roundDurationMinutes: 80,
      topCut: 0,
      allowSelfJoin: true,
      allowLateEntry: false,
    };
  }
  return {
    scoringMode: 'rcq_mtr',
    points: { win: 3, draw: 1, loss: 0, bye: 3 },
    requireTableConfirmation: true,
    totalRounds: 0,
    roundDurationMinutes: 50,
    topCut: 0,
    allowSelfJoin: true,
    allowLateEntry: false,
  };
}

function roundRulePts(v) {
  return Math.round(Number(v) * 100) / 100;
}

export function normalizeTournamentRules(
  raw,
  format = 'commander',
  { fallback = null, strict = false } = {}
) {
  const pod4 = isPod4Format(format);
  const defaults = defaultTournamentRulesForFormat(format);
  const base =
    fallback && typeof fallback === 'object'
      ? normalizeTournamentRules(fallback, format, { strict: false })
      : defaults;

  if (raw === undefined || raw === null) {
    return { ...base, points: { ...base.points } };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    if (strict) {
      const err = new Error('tournamentRules debe ser un objeto');
      err.statusCode = 400;
      throw err;
    }
    return { ...base, points: { ...base.points } };
  }

  const allowedModes = pod4 ? SCORING_MODES_POD4 : SCORING_MODES_1V1;
  let scoringMode = base.scoringMode;
  if ('scoringMode' in raw && raw.scoringMode !== undefined && raw.scoringMode !== null && raw.scoringMode !== '') {
    const candidate = String(raw.scoringMode).trim().toLowerCase();
    if (!allowedModes.includes(candidate)) {
      if (strict) {
        const err = new Error(
          `Modo de puntuación inválido para ${pod4 ? 'Commander (4 jugadores)' : 'formato 1v1'}. Valores permitidos: ${allowedModes.join(', ')}`
        );
        err.statusCode = 400;
        throw err;
      }
      scoringMode = defaults.scoringMode;
    } else {
      scoringMode = candidate;
    }
  } else if (!allowedModes.includes(scoringMode)) {
    scoringMode = defaults.scoringMode;
  }

  const points = pod4
    ? { ...base.points }
    : { win: 3, draw: 1, loss: 0, bye: 3 };

  if (pod4 && 'points' in raw && raw.points !== undefined) {
    if (!raw.points || typeof raw.points !== 'object' || Array.isArray(raw.points)) {
      if (strict) {
        const err = new Error('tournamentRules.points debe ser un objeto');
        err.statusCode = 400;
        throw err;
      }
    } else {
      for (const k of ['win', 'draw', 'loss', 'bye']) {
        if (k in raw.points && raw.points[k] !== undefined && raw.points[k] !== '') {
          const n = Number(raw.points[k]);
          if (!Number.isFinite(n) || n < 0 || n > 100) {
            if (strict) {
              const err = new Error(`tournamentRules.points.${k} debe estar entre 0 y 100`);
              err.statusCode = 400;
              throw err;
            }
          } else {
            points[k] = roundRulePts(n);
          }
        }
      }
    }
  } else if (!pod4 && strict && 'points' in raw && raw.points !== undefined) {
    if (!raw.points || typeof raw.points !== 'object' || Array.isArray(raw.points)) {
      const err = new Error('tournamentRules.points debe ser un objeto');
      err.statusCode = 400;
      throw err;
    }
  }

  let requireTableConfirmation = base.requireTableConfirmation;
  if ('requireTableConfirmation' in raw && raw.requireTableConfirmation !== undefined) {
    if (typeof raw.requireTableConfirmation !== 'boolean') {
      if (strict) {
        const err = new Error('requireTableConfirmation debe ser booleano');
        err.statusCode = 400;
        throw err;
      }
    } else {
      requireTableConfirmation = raw.requireTableConfirmation;
    }
  }

  let allowSelfJoin = base.allowSelfJoin;
  if ('allowSelfJoin' in raw && raw.allowSelfJoin !== undefined) {
    if (typeof raw.allowSelfJoin !== 'boolean') {
      if (strict) {
        const err = new Error('allowSelfJoin debe ser booleano');
        err.statusCode = 400;
        throw err;
      }
    } else {
      allowSelfJoin = raw.allowSelfJoin;
    }
  }

  let allowLateEntry = base.allowLateEntry;
  if ('allowLateEntry' in raw && raw.allowLateEntry !== undefined) {
    if (typeof raw.allowLateEntry !== 'boolean') {
      if (strict) {
        const err = new Error('allowLateEntry debe ser booleano');
        err.statusCode = 400;
        throw err;
      }
    } else {
      allowLateEntry = raw.allowLateEntry;
    }
  }

  let totalRounds = base.totalRounds;
  if ('totalRounds' in raw && raw.totalRounds !== undefined && raw.totalRounds !== '') {
    const n = Math.trunc(Number(raw.totalRounds));
    if (!Number.isFinite(n) || n < 0 || n > 15) {
      if (strict) {
        const err = new Error('totalRounds debe ser un entero entre 0 y 15');
        err.statusCode = 400;
        throw err;
      }
    } else {
      totalRounds = n;
    }
  }

  const allowedTopCuts = pod4 ? [0, 4] : [0, 4, 8];
  let topCut = allowedTopCuts.includes(base.topCut) ? base.topCut : 0;
  if ('topCut' in raw && raw.topCut !== undefined && raw.topCut !== '') {
    const n = Math.trunc(Number(raw.topCut));
    if (!allowedTopCuts.includes(n)) {
      if (strict) {
        const err = new Error(`topCut inválido. Valores permitidos: ${allowedTopCuts.join(', ')}`);
        err.statusCode = 400;
        throw err;
      }
    } else {
      topCut = n;
    }
  }

  let roundDurationMinutes = base.roundDurationMinutes ?? (pod4 ? 80 : 50);
  if (
    'roundDurationMinutes' in raw &&
    raw.roundDurationMinutes !== undefined &&
    raw.roundDurationMinutes !== ''
  ) {
    const n = Math.trunc(Number(raw.roundDurationMinutes));
    if (!Number.isFinite(n) || n < 10 || n > 240) {
      if (strict) {
        const err = new Error('roundDurationMinutes debe ser un entero entre 10 y 240');
        err.statusCode = 400;
        throw err;
      }
    } else {
      roundDurationMinutes = n;
    }
  }

  return {
    scoringMode,
    points,
    requireTableConfirmation,
    totalRounds,
    roundDurationMinutes,
    topCut,
    allowSelfJoin,
    allowLateEntry,
  };
}

export const ALLOWED_STATUS_TRANSITIONS = Object.freeze({
  draft: Object.freeze(['published', 'in_progress', 'closed']),
  published: Object.freeze(['draft', 'in_progress', 'closed']),
  in_progress: Object.freeze(['draft', 'closed']),
  closed: Object.freeze([]),
});

export const RESERVED_ORGANIZATION_SLUGS = Object.freeze([
  'admin',
  'api',
  'store',
  'play',
  'player',
  'players',
  'login',
  'logout',
  'register',
  'auth',
  'account',
  'settings',
  'me',
  'new',
  'edit',
  'null',
  'undefined',
  'tournaments',
  'organizers',
  'organizations',
  'leagues',
  'rankings',
]);

const RESERVED_SLUG_SET = new Set(RESERVED_ORGANIZATION_SLUGS);
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const FORBIDDEN_PUBLIC_ORGANIZATION_KEYS = Object.freeze([
  'id',
  'organizationId',
  'storeId',
  'ownerUid',
  'ownerEmail',
  'ownerName',
  'billing',
  'planTier',
  'stripeCustomerId',
  'stripeSubscriptionId',
  'adminMeta',
  'defaultStoreMarginPct',
]);

const FORBIDDEN_ORG_KEY_SET = new Set(FORBIDDEN_PUBLIC_ORGANIZATION_KEYS);

export const DEFAULT_TOURNAMENT_PUBLIC_VISIBILITY = Object.freeze({
  showRegisteredCount: true,
  showAttendeesList: false,
  showPlayerElo: false,
  showAverageElo: false,
  showStandings: false,
});

export const TOURNAMENT_VISIBILITY_KEYS = Object.freeze(
  Object.keys(DEFAULT_TOURNAMENT_PUBLIC_VISIBILITY)
);

export const FORBIDDEN_PUBLIC_FINANCIAL_KEYS = Object.freeze([
  'config',
  'metrics',
  'netProfit',
  'totalCost',
  'prizeCost',
  'prizeMarket',
  'actualRevenue',
  'totalRevenue',
  'profitMarginPct',
  'profitPerPlayer',
  'storeMarginPct',
  'deadStockCost',
  'deadStockLiquidatedCost',
  'deadStockLiquidatedMarket',
  'acquisitionSavings',
  'savings',
  'limitedUnitCost',
  'limitedUnitsPerPlayer',
  'limitedExtraPerPlayer',
  'limitedMaterialCost',
  'limitedMaterialPerPlayer',
  'extraCosts',
  'prizeBudget',
  'targetProfit',
  'targetProfitPct',
  'profitMode',
  'costMix',
  'notes',
]);

const FORBIDDEN_KEY_SET = new Set(FORBIDDEN_PUBLIC_FINANCIAL_KEYS);

const PUBLIC_EVENT_ALLOWLIST = Object.freeze([
  'id',
  'schemaVersion',
  'organizationSlug',
  'organizationName',
  'zoneCode',
  'game',
  'format',
  'eventType',
  'name',
  'playedAt',
  'status',
  'currency',
  'entryFee',
  'capacity',
  'registeredCount',
  'checkedInCount',
  'currentRound',
  'liveStage',
  'roundDurationMinutes',
  'roundEndsAt',
  'timerPaused',
  'pausedRemainingMs',
  'pairingsPublishedAt',
  'publicPrizes',
  'publicVisibility',
  'tournamentRules',
  'eloStats',
  'tags',
  'leagueId',
  'createdAt',
  'updatedAt',
  'publishedAt',
  'startedAt',
  'closedAt',
]);

function toFiniteNumber(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeOrganizationSlug(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
}

export function isValidOrganizationSlug(slug) {
  return (
    typeof slug === 'string' &&
    slug.length >= 3 &&
    slug.length <= 64 &&
    SLUG_RE.test(slug) &&
    !RESERVED_SLUG_SET.has(slug)
  );
}

const GENERIC_SLUG_NAMES = new Set([
  'mi-tienda',
  'mi-espacio',
  'nueva-organizacion',
  'organizador',
  'tienda',
]);

function shortOrgHash(raw) {
  const str = String(raw || '');
  let h = 5381;
  for (let i = 0; i < str.length; i += 1) {
    h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
  }
  return h.toString(36).slice(0, 4).padStart(4, '0');
}

function clipSlugJoin(base, suffix) {
  const cleanSuffix = normalizeOrganizationSlug(suffix);
  if (!cleanSuffix) return '';
  const maxBase = 63 - cleanSuffix.length;
  if (maxBase < 2) return '';
  const clipped = String(base || '').slice(0, maxBase).replace(/-+$/g, '');
  return clipped ? `${clipped}-${cleanSuffix}` : '';
}

export function buildOrganizationSlugCandidates({
  name = '',
  email = '',
  organizationId = '',
  isStore = false,
} = {}) {
  const rawName = String(name || '').trim();
  const normalizedName = !rawName || isEmailLikeName(rawName) ? '' : normalizeOrganizationSlug(rawName);
  const nameSlug = GENERIC_SLUG_NAMES.has(normalizedName) ? '' : normalizedName;

  const rawEmail = String(email || '').trim().toLowerCase();
  const atIdx = rawEmail.indexOf('@');
  const rawLocal = atIdx > 0 ? rawEmail.slice(0, atIdx) : '';
  const emailLocal = normalizeOrganizationSlug(rawLocal);
  const digitsMatch = emailLocal.match(/([0-9]{2,4})$/);
  const accountDigits = digitsMatch ? digitsMatch[1] : '';
  const orgHash = shortOrgHash(organizationId || `${rawName}:${emailLocal}`);

  const seen = new Set();
  const candidates = [];
  const push = (val) => {
    const c = String(val || '').slice(0, 64).replace(/-+$/g, '');
    if (!c || seen.has(c) || !isValidOrganizationSlug(c)) return;
    seen.add(c);
    candidates.push(c);
  };

  if (isValidOrganizationSlug(nameSlug)) {
    push(nameSlug);
    if (accountDigits && !nameSlug.endsWith(accountDigits)) {
      push(clipSlugJoin(nameSlug, accountDigits));
    }
    if (emailLocal && emailLocal !== nameSlug && !nameSlug.includes(emailLocal)) {
      push(clipSlugJoin(nameSlug, emailLocal));
    }
    push(clipSlugJoin(nameSlug, orgHash));
    for (let i = 2; i <= 20; i += 1) {
      push(clipSlugJoin(nameSlug, String(i)));
    }
  } else if (isValidOrganizationSlug(emailLocal)) {
    push(emailLocal);
    push(clipSlugJoin(emailLocal, orgHash));
    for (let i = 2; i <= 20; i += 1) {
      push(clipSlugJoin(emailLocal, String(i)));
    }
  } else {
    const prefix = isStore ? 'tienda' : 'org';
    const base = `${prefix}-${orgHash}`;
    push(base);
    for (let i = 2; i <= 10; i += 1) {
      push(clipSlugJoin(base, String(i)));
    }
  }

  return candidates;
}

export function buildBaseOrganizationSlug(name, email = '', isStore = false) {
  return buildOrganizationSlugCandidates({ name, email, isStore })[0] || '';
}

export function isEmailLikeName(name) {
  return /@/.test(String(name || ''));
}

export function sanitizePublicOrganizerName(rawName, fallback = 'Mi tienda') {
  const trimmed = String(rawName || '').trim().slice(0, 120);
  if (!trimmed || isEmailLikeName(trimmed)) return fallback;
  return trimmed;
}

export function normalizeTournamentPublicVisibility(
  raw,
  fallback = DEFAULT_TOURNAMENT_PUBLIC_VISIBILITY
) {
  const base = fallback && typeof fallback === 'object' ? fallback : DEFAULT_TOURNAMENT_PUBLIC_VISIBILITY;
  const input = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const key of TOURNAMENT_VISIBILITY_KEYS) {
    if (typeof input[key] === 'boolean') {
      out[key] = input[key];
    } else if (typeof base[key] === 'boolean') {
      out[key] = base[key];
    } else {
      out[key] = DEFAULT_TOURNAMENT_PUBLIC_VISIBILITY[key];
    }
  }
  return out;
}

export function sanitizeEloStats(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const numOrNull = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    averageElo: numOrNull(raw.averageElo),
    minElo: numOrNull(raw.minElo),
    maxElo: numOrNull(raw.maxElo),
    ratedPlayersCount: Math.max(0, Math.floor(toFiniteNumber(raw.ratedPlayersCount, 0))),
  };
}

/**
 * Strict allowlist projection for public organizer/store views.
 * Never leaks internal IDs (org_{uid}), ownerUid, ownerEmail, ownerName, or billing metadata.
 */
export function toPublicOrganizationView(orgDoc = {}) {
  const verifyMeta = computePublicVerificationMeta(orgDoc);
  const out = {
    slug: typeof orgDoc.slug === 'string' ? orgDoc.slug : '',
    name: sanitizePublicOrganizerName(orgDoc.name, 'Organizador'),
    type: String(orgDoc.type || 'store'),
    city: String(orgDoc.city || ''),
    country: String(orgDoc.country || ''),
    zoneCode: String(orgDoc.zoneCode || ''),
    description: String(orgDoc.description || ''),
    logoUrl: String(orgDoc.logoUrl || ''),
    isStore: verifyMeta.isStore,
    verificationLevel: verifyMeta.verificationLevel,
    verificationTier: verifyMeta.verificationTier,
    verificationBadgeLabel: verifyMeta.verificationBadgeLabel,
  };
  for (const key of Object.keys(out)) {
    if (FORBIDDEN_ORG_KEY_SET.has(key)) {
      delete out[key];
    }
  }
  return out;
}

export function normalizeTournamentStatus(status, fallback = 'draft') {
  const s = String(status || '').trim().toLowerCase();
  return TOURNAMENT_STATUSES.includes(s) ? s : fallback;
}

export function canTransitionTournamentStatus(fromStatus, toStatus) {
  const from = normalizeTournamentStatus(fromStatus, 'draft');
  const to = String(toStatus || '').trim().toLowerCase();
  if (!TOURNAMENT_STATUSES.includes(to)) return false;
  if (from === to) return true;
  const allowed = ALLOWED_STATUS_TRANSITIONS[from] || [];
  return allowed.includes(to);
}

/**
 * Projects a prize item strictly onto public-safe fields so internal margins,
 * unit costs, dead-stock flags, and simulator metadata never leak.
 */
export function sanitizePublicPrize(prize) {
  if (!prize || typeof prize !== 'object') return null;
  let faceValue = toFiniteNumber(prize.faceValue, 0);
  if (faceValue <= 0) {
    const prices = prize.prices && typeof prize.prices === 'object' ? prize.prices : {};
    const isFoil = prize.finish === 'foil';
    const candidates = [
      prize.marketValue,
      prize.manualPrice,
      isFoil ? prices.eur_foil : prices.eur,
      isFoil ? prices.usd_foil : prices.usd,
      isFoil ? prices.eur : prices.eur_foil,
      isFoil ? prices.usd : prices.usd_foil,
    ];
    for (const c of candidates) {
      const n = toFiniteNumber(c, 0);
      if (n > 0) {
        faceValue = n;
        break;
      }
    }
  }
  const clean = {
    place: typeof prize.place === 'string' ? prize.place.slice(0, 40) : '',
    kind: typeof prize.kind === 'string' ? prize.kind.slice(0, 32) : 'custom',
    name: typeof prize.name === 'string' ? prize.name.slice(0, 120) : '',
    qty: Math.max(0, Math.floor(toFiniteNumber(prize.qty, 1))),
    faceValue: Math.round(faceValue * 100) / 100,
    imageSmall: typeof prize.imageSmall === 'string' ? prize.imageSmall : '',
    imageUrl: typeof prize.imageUrl === 'string' ? prize.imageUrl : '',
  };
  return clean;
}

/**
 * Sanitizes awarded prizes records (delivered prizes + recipients) stored privately
 * on the staff-facing event doc. Never stores emails or internal cost margins.
 */
export function sanitizeAwardedPrizes(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const place = String(item.place ?? '').trim().slice(0, 40);
    const prizeName = String(item.prizeName ?? item.name ?? '').trim().slice(0, 120);
    const kind = String(item.kind ?? 'custom').trim().slice(0, 32) || 'custom';
    const qtyRaw = Math.floor(toFiniteNumber(item.qty, 1));
    const qty = qtyRaw >= 1 ? Math.min(999, qtyRaw) : 1;
    const faceRaw = toFiniteNumber(item.faceValue, 0);
    const faceValue = faceRaw >= 0 ? Math.round(faceRaw * 100) / 100 : 0;
    const recipientName = String(item.recipientName ?? '').trim().slice(0, 80);
    const rawUid = typeof item.recipientUid === 'string' ? item.recipientUid.trim().slice(0, 128) : '';
    const recipientUid = rawUid || null;
    const safeImg = (v) => (typeof v === 'string' && /^https:\/\//i.test(v.trim()) ? v.trim().slice(0, 400) : '');
    const imageSmall = safeImg(item.imageSmall);
    const imageUrl = safeImg(item.imageUrl);
    if (!prizeName && !recipientName && !place) continue;
    out.push({
      place,
      prizeName,
      kind,
      qty,
      faceValue,
      recipientName,
      recipientUid,
      ...(imageSmall ? { imageSmall } : {}),
      ...(imageUrl ? { imageUrl } : {}),
    });
    if (out.length >= 100) break;
  }
  return out;
}

/**
 * Splits a full store tournament record into:
 *   - eventDoc: stored in root `tournaments/{tid}` (zero private financial keys)
 *   - financialDoc: stored in `organizations/{orgId}/tournamentFinancials/{tid}`
 */
export function splitTournamentRecord(
  record = {},
  {
    tournamentId = '',
    organizationId = '',
    organizationSlug = '',
    organizationName = '',
    organizationListed = false,
    zoneCode = '',
    createdByUid = '',
    status = 'draft',
    defaultPublicVisibility = DEFAULT_TOURNAMENT_PUBLIC_VISIBILITY,
    now = new Date().toISOString(),
  } = {}
) {
  const resolvedStatus = normalizeTournamentStatus(status, 'draft');
  const rawPrizes = Array.isArray(record.config?.prizes)
    ? record.config.prizes
    : Array.isArray(record.publicPrizes)
      ? record.publicPrizes
      : [];
  const publicPrizes = rawPrizes.map(sanitizePublicPrize).filter(Boolean);

  const plannedPlayers = Math.max(
    0,
    Math.floor(toFiniteNumber(record.plannedPlayers ?? record.capacity ?? record.config?.players, 0))
  );
  const actualPlayers = Math.max(
    0,
    Math.floor(toFiniteNumber(record.actualPlayers ?? record.players ?? record.config?.players, plannedPlayers))
  );
  const currency = String(record.currency ?? record.config?.currency ?? 'eur').trim().toLowerCase() === 'usd'
    ? 'usd'
    : 'eur';

  const resolvedFormat = String(record.format || 'commander').trim().toLowerCase().slice(0, 32);
  const rawJoinCode = typeof record.joinCode === 'string' ? record.joinCode.trim().toUpperCase().slice(0, 16) : '';
  const resolvedRules = normalizeTournamentRules(record.tournamentRules, resolvedFormat);
  const liveStage = LIVE_STAGES.includes(String(record.liveStage || ''))
    ? String(record.liveStage)
    : 'idle';

  const eventDoc = {
    schemaVersion: 1,
    organizationId: String(organizationId || ''),
    organizationSlug: String(organizationSlug || '').trim().slice(0, 64),
    organizationName: sanitizePublicOrganizerName(organizationName, ''),
    organizationListed: Boolean(organizationListed),
    zoneCode: String(zoneCode || '').trim().slice(0, 24),
    createdByUid: String(createdByUid || ''),
    organizerUid: String(record.organizerUid || createdByUid || ''),
    storeId: record.storeId ? String(record.storeId).slice(0, 128) : null,
    game: String(record.game || 'mtg').trim().toLowerCase().slice(0, 32) || 'mtg',
    format: resolvedFormat,
    eventType: String(record.eventType || 'weekly').trim().toLowerCase().slice(0, 32),
    name: String(record.name || 'Torneo sin nombre').trim().slice(0, 120),
    playedAt: String(record.playedAt || now.slice(0, 10)).slice(0, 10),
    status: resolvedStatus,
    currency,
    entryFee: toFiniteNumber(record.metrics?.entryFee ?? record.config?.fixedEntryFee ?? record.entryFee, 0),
    capacity: plannedPlayers,
    actualPlayers,
    registeredCount: Math.max(0, Math.floor(toFiniteNumber(record.registeredCount, 0))),
    checkedInCount: Math.max(0, Math.floor(toFiniteNumber(record.checkedInCount, 0))),
    currentRound: Math.max(0, Math.floor(toFiniteNumber(record.currentRound, 0))),
    liveStage,
    roundDurationMinutes: resolvedRules.roundDurationMinutes,
    roundEndsAt: record.roundEndsAt || null,
    timerPaused: Boolean(record.timerPaused),
    pausedRemainingMs:
      Number.isFinite(Number(record.pausedRemainingMs)) && Number(record.pausedRemainingMs) >= 0
        ? Math.floor(Number(record.pausedRemainingMs))
        : null,
    pairingsPublishedAt: record.pairingsPublishedAt || null,
    joinCode: rawJoinCode || null,
    publicPrizes,
    awardedPrizes: sanitizeAwardedPrizes(record.awardedPrizes),
    publicVisibility: normalizeTournamentPublicVisibility(
      record.publicVisibility,
      defaultPublicVisibility
    ),
    tournamentRules: resolvedRules,
    eloStats: sanitizeEloStats(record.eloStats),
    tags: Array.isArray(record.tags)
      ? record.tags.map((t) => String(t).trim().slice(0, 32)).filter(Boolean).slice(0, 15)
      : [],
    leagueId: record.leagueId ? String(record.leagueId).slice(0, 128) : null,
    createdAt: now,
    updatedAt: now,
    publishedAt: resolvedStatus === 'published' ? now : null,
    startedAt: resolvedStatus === 'in_progress' ? now : null,
    closedAt: resolvedStatus === 'closed' ? now : null,
  };

  for (const key of Object.keys(eventDoc)) {
    if (FORBIDDEN_KEY_SET.has(key)) {
      delete eventDoc[key];
    }
  }

  const metrics = record.metrics && typeof record.metrics === 'object' ? { ...record.metrics } : null;
  const config = record.config && typeof record.config === 'object' ? { ...record.config } : null;

  const financialDoc = {
    schemaVersion: 1,
    tournamentId: String(tournamentId || ''),
    organizationId: String(organizationId || ''),
    createdByUid: String(createdByUid || ''),
    currency,
    plannedPlayers,
    actualPlayers,
    notes: String(record.notes || '').trim().slice(0, 500),
    config,
    metrics,
    totalRevenue: toFiniteNumber(metrics?.actualRevenue ?? record.totalRevenue, 0),
    totalCost: toFiniteNumber(metrics?.totalCost ?? record.totalCost, 0),
    netProfit: toFiniteNumber(metrics?.netProfit ?? record.netProfit, 0),
    savings: toFiniteNumber(metrics?.acquisitionSavings ?? record.savings, 0),
    deadStockCost: toFiniteNumber(metrics?.deadStockLiquidatedCost ?? record.deadStockCost, 0),
    createdAt: now,
    updatedAt: now,
  };

  return { eventDoc, financialDoc };
}

/**
 * Reconstructs the full tournament view for authenticated organization staff.
 */
export function mergeTournamentForStaff(eventDoc = {}, financialDoc = null) {
  const fin = financialDoc && typeof financialDoc === 'object' ? financialDoc : {};
  const id = String(eventDoc.id || fin.tournamentId || '');
  const actualPlayers = fin.actualPlayers ?? eventDoc.actualPlayers ?? eventDoc.capacity ?? 0;
  const plannedPlayers = fin.plannedPlayers ?? eventDoc.capacity ?? actualPlayers;
  const currency = eventDoc.currency || fin.currency || 'eur';

  return {
    id,
    schemaVersion: eventDoc.schemaVersion || 1,
    organizationId: eventDoc.organizationId || fin.organizationId || '',
    organizationSlug: eventDoc.organizationSlug || '',
    organizationName: eventDoc.organizationName || '',
    organizationListed: Boolean(eventDoc.organizationListed),
    zoneCode: eventDoc.zoneCode || '',
    createdByUid: eventDoc.createdByUid || fin.createdByUid || '',
    organizerUid: eventDoc.organizerUid || eventDoc.createdByUid || fin.createdByUid || '',
    storeId: eventDoc.storeId || null,
    game: eventDoc.game || 'mtg',
    name: eventDoc.name || 'Torneo sin nombre',
    playedAt: eventDoc.playedAt || '',
    format: eventDoc.format || 'commander',
    eventType: eventDoc.eventType || 'weekly',
    status: normalizeTournamentStatus(eventDoc.status, 'draft'),
    currency,
    entryFee: eventDoc.entryFee ?? fin.metrics?.entryFee ?? 0,
    plannedPlayers,
    actualPlayers,
    players: actualPlayers,
    capacity: eventDoc.capacity ?? plannedPlayers,
    registeredCount: eventDoc.registeredCount ?? 0,
    checkedInCount: eventDoc.checkedInCount ?? 0,
    currentRound: eventDoc.currentRound ?? 0,
    liveStage: LIVE_STAGES.includes(String(eventDoc.liveStage || '')) ? eventDoc.liveStage : 'idle',
    roundDurationMinutes:
      eventDoc.roundDurationMinutes ??
      normalizeTournamentRules(eventDoc.tournamentRules, eventDoc.format || 'commander').roundDurationMinutes,
    roundEndsAt: eventDoc.roundEndsAt || null,
    timerPaused: Boolean(eventDoc.timerPaused),
    pausedRemainingMs:
      eventDoc.pausedRemainingMs !== undefined && eventDoc.pausedRemainingMs !== null
        ? eventDoc.pausedRemainingMs
        : null,
    pairingsPublishedAt: eventDoc.pairingsPublishedAt || null,
    joinCode: eventDoc.joinCode || null,
    leagueId: eventDoc.leagueId || null,
    tags: Array.isArray(eventDoc.tags) ? eventDoc.tags : [],
    publicPrizes: Array.isArray(eventDoc.publicPrizes) ? eventDoc.publicPrizes : [],
    awardedPrizes: Array.isArray(eventDoc.awardedPrizes) ? eventDoc.awardedPrizes : [],
    publicVisibility: normalizeTournamentPublicVisibility(eventDoc.publicVisibility),
    tournamentRules: normalizeTournamentRules(eventDoc.tournamentRules, eventDoc.format || 'commander'),
    eloStats: sanitizeEloStats(eventDoc.eloStats),
    notes: fin.notes || '',
    config: fin.config || null,
    metrics: fin.metrics || null,
    totalRevenue: fin.totalRevenue ?? fin.metrics?.actualRevenue ?? 0,
    totalCost: fin.totalCost ?? fin.metrics?.totalCost ?? 0,
    netProfit: fin.netProfit ?? fin.metrics?.netProfit ?? 0,
    savings: fin.savings ?? fin.metrics?.acquisitionSavings ?? 0,
    deadStockCost: fin.deadStockCost ?? fin.metrics?.deadStockLiquidatedCost ?? 0,
    createdAt: eventDoc.createdAt || fin.createdAt || null,
    updatedAt: eventDoc.updatedAt || fin.updatedAt || null,
    publishedAt: eventDoc.publishedAt || null,
    startedAt: eventDoc.startedAt || null,
    closedAt: eventDoc.closedAt || null,
  };
}

/**
 * Strict allowlist projection for public/player tournament reads.
 * Guarantees zero financial leakage and never exposes organizationId or actualPlayers.
 */
export function toPublicTournamentView(eventDoc = {}) {
  const vis = normalizeTournamentPublicVisibility(eventDoc.publicVisibility);
  const out = {};
  for (const key of PUBLIC_EVENT_ALLOWLIST) {
    if (key in eventDoc && !FORBIDDEN_KEY_SET.has(key)) {
      if (key === 'publicPrizes') {
        out.publicPrizes = Array.isArray(eventDoc.publicPrizes)
          ? eventDoc.publicPrizes.map(sanitizePublicPrize).filter(Boolean)
          : [];
      } else {
        out[key] = eventDoc[key];
      }
    }
  }
  out.organizationSlug = typeof eventDoc.organizationSlug === 'string' ? eventDoc.organizationSlug : '';
  out.organizationName = sanitizePublicOrganizerName(eventDoc.organizationName, '');
  out.publicVisibility = vis;
  out.tournamentRules = normalizeTournamentRules(eventDoc.tournamentRules, eventDoc.format || 'commander');
  out.registeredCount = vis.showRegisteredCount
    ? Math.max(0, Math.floor(toFiniteNumber(eventDoc.registeredCount, 0)))
    : null;
  out.checkedInCount = vis.showRegisteredCount
    ? Math.max(0, Math.floor(toFiniteNumber(eventDoc.checkedInCount, 0)))
    : null;
  out.eloStats = vis.showAverageElo ? sanitizeEloStats(eventDoc.eloStats) : null;
  out.status = normalizeTournamentStatus(out.status, 'draft');
  return out;
}

/**
 * Strict allowlist projection for a single attendee inside a public tournament view.
 * Never exposes uid, playerUid, email, playerEmail, notes, or phone.
 */
export function toPublicAttendeeView(reg = {}, publicVisibility) {
  const vis = normalizeTournamentPublicVisibility(publicVisibility);
  const rawElo = reg?.playerElo ?? reg?.elo;
  const parsedElo = rawElo === null || rawElo === undefined || rawElo === '' ? null : Number(rawElo);
  return {
    displayName: sanitizePublicOrganizerName(reg?.playerDisplayName || reg?.displayName, 'Jugador'),
    registeredAt: reg?.registeredAt || reg?.createdAt || null,
    ...(vis.showPlayerElo ? { elo: Number.isFinite(parsedElo) ? parsedElo : null } : {}),
  };
}

/**
 * Full public tournament detail view respecting the organizer's publicVisibility flags.
 */
export function toPublicTournamentDetailView(
  eventDoc = {},
  { registrations = [], standings = [] } = {}
) {
  const base = toPublicTournamentView(eventDoc);
  const vis = base.publicVisibility;

  const attendees = vis.showAttendeesList
    ? (Array.isArray(registrations) ? registrations : []).map((r) => toPublicAttendeeView(r, vis))
    : null;

  const publicStandings = vis.showStandings
    ? (Array.isArray(standings) ? standings : []).map((s, idx) => {
        const rawElo = s?.playerElo ?? s?.elo;
        const parsedElo = rawElo === null || rawElo === undefined || rawElo === '' ? null : Number(rawElo);
        return {
          rank: Number.isFinite(Number(s?.rank)) ? Math.max(1, Math.floor(Number(s.rank))) : idx + 1,
          displayName: sanitizePublicOrganizerName(s?.playerDisplayName || s?.displayName, 'Jugador'),
          points: toFiniteNumber(s?.points, 0),
          ...(vis.showPlayerElo ? { elo: Number.isFinite(parsedElo) ? parsedElo : null } : {}),
        };
      })
    : null;

  return {
    ...base,
    attendees,
    standings: publicStandings,
  };
}
