// Pure tournament prize & entry fee calculator (shared between Node tests and browser UI).

export const toNum = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

export function getMarketPrice(prices, currency = 'eur', finish = 'nonfoil') {
  const p = prices || {};
  const primaryKey = finish === 'foil' ? `${currency}_foil` : currency;
  const primary = toNum(p[primaryKey]);
  if (primary !== null) return { price: primary, key: primaryKey };

  // Fallback to opposite finish if the requested one is missing on Scryfall.
  const altKey = finish === 'foil' ? currency : `${currency}_foil`;
  const alt = toNum(p[altKey]);
  if (alt !== null) return { price: alt, key: altKey };

  return { price: null, key: null };
}

export const ALLOWED_FORMATS = [
  'modern',
  'commander',
  'standard',
  'pioneer',
  'pauper',
  'legacy',
  'vintage',
  'premodern',
  'draft',
  'sealed',
  'prerelease',
  'other',
];

export const TOURNAMENT_FORMATS = {
  commander: {
    id: 'commander',
    label: 'Commander',
    category: 'multiplayer',
    matchMode: 'pod4',
    isLimited: false,
    scryfallQuery: 'f:commander',
    hasReservedList: true,
    defaultPlayers: 16,
    playerPresets: [8, 12, 16, 20, 24, 32],
    minStaplePrice: 2,
    defaultEventType: 'weekly',
  },
  modern: {
    id: 'modern',
    label: 'Modern',
    category: 'constructed',
    matchMode: '1v1',
    isLimited: false,
    scryfallQuery: 'f:modern',
    hasReservedList: false,
    defaultPlayers: 16,
    playerPresets: [8, 12, 16, 24, 32, 64],
    minStaplePrice: 2,
    defaultEventType: 'weekly',
  },
  standard: {
    id: 'standard',
    label: 'Standard',
    category: 'constructed',
    matchMode: '1v1',
    isLimited: false,
    scryfallQuery: 'f:standard',
    hasReservedList: false,
    defaultPlayers: 16,
    playerPresets: [8, 12, 16, 24, 32, 64],
    minStaplePrice: 1,
    defaultEventType: 'fnm',
  },
  pioneer: {
    id: 'pioneer',
    label: 'Pioneer',
    category: 'constructed',
    matchMode: '1v1',
    isLimited: false,
    scryfallQuery: 'f:pioneer',
    hasReservedList: false,
    defaultPlayers: 16,
    playerPresets: [8, 12, 16, 24, 32, 64],
    minStaplePrice: 1,
    defaultEventType: 'weekly',
  },
  pauper: {
    id: 'pauper',
    label: 'Pauper',
    category: 'constructed',
    matchMode: '1v1',
    isLimited: false,
    scryfallQuery: 'f:pauper',
    hasReservedList: false,
    defaultPlayers: 16,
    playerPresets: [8, 12, 16, 24, 32, 64],
    minStaplePrice: 0.5,
    defaultEventType: 'weekly',
  },
  legacy: {
    id: 'legacy',
    label: 'Legacy',
    category: 'constructed',
    matchMode: '1v1',
    isLimited: false,
    scryfallQuery: 'f:legacy',
    hasReservedList: true,
    defaultPlayers: 16,
    playerPresets: [8, 12, 16, 24, 32, 64],
    minStaplePrice: 2,
    defaultEventType: 'rcq',
  },
  vintage: {
    id: 'vintage',
    label: 'Vintage',
    category: 'constructed',
    matchMode: '1v1',
    isLimited: false,
    scryfallQuery: 'f:vintage',
    hasReservedList: true,
    defaultPlayers: 8,
    playerPresets: [8, 12, 16, 24, 32],
    minStaplePrice: 2,
    defaultEventType: 'rcq',
  },
  premodern: {
    id: 'premodern',
    label: 'Premodern',
    category: 'constructed',
    matchMode: '1v1',
    isLimited: false,
    scryfallQuery: 'f:premodern',
    hasReservedList: true,
    defaultPlayers: 16,
    playerPresets: [8, 12, 16, 24, 32],
    minStaplePrice: 2,
    defaultEventType: 'weekly',
  },
  draft: {
    id: 'draft',
    label: 'Draft',
    category: 'limited',
    matchMode: '1v1',
    isLimited: true,
    scryfallQuery: '',
    hasReservedList: false,
    defaultPlayers: 8,
    playerPresets: [8, 12, 16, 24, 32],
    minStaplePrice: 1,
    defaultEventType: 'fnm',
    limitedDefaults: {
      unitsPerPlayer: 3,
      unitCost: 3.4,
      unitLabel: 'Sobres / jug.',
      costLabel: 'Coste / sobre',
    },
  },
  sealed: {
    id: 'sealed',
    label: 'Sealed',
    category: 'limited',
    matchMode: '1v1',
    isLimited: true,
    scryfallQuery: '',
    hasReservedList: false,
    defaultPlayers: 16,
    playerPresets: [8, 12, 16, 24, 32, 64],
    minStaplePrice: 1,
    defaultEventType: 'weekly',
    limitedDefaults: {
      unitsPerPlayer: 6,
      unitCost: 3.4,
      unitLabel: 'Sobres / jug.',
      costLabel: 'Coste / sobre',
    },
  },
  prerelease: {
    id: 'prerelease',
    label: 'Presentación',
    category: 'limited',
    matchMode: '1v1',
    isLimited: true,
    scryfallQuery: '',
    hasReservedList: false,
    defaultPlayers: 16,
    playerPresets: [8, 12, 16, 24, 32, 64],
    minStaplePrice: 1,
    defaultEventType: 'prerelease',
    limitedDefaults: {
      unitsPerPlayer: 1,
      unitCost: 22,
      unitLabel: 'Packs / jug.',
      costLabel: 'Coste pack pres.',
    },
  },
  other: {
    id: 'other',
    label: 'Otro 1v1',
    category: 'constructed',
    matchMode: '1v1',
    isLimited: false,
    scryfallQuery: '',
    hasReservedList: true,
    defaultPlayers: 16,
    playerPresets: [8, 12, 16, 24, 32],
    minStaplePrice: 1,
    defaultEventType: 'weekly',
  },
};

export function getFormatMeta(format = 'commander') {
  const key = String(format ?? '').trim().toLowerCase();
  return TOURNAMENT_FORMATS[key] || TOURNAMENT_FORMATS.commander;
}

export function calcMatchStructure(players = 0, format = 'commander') {
  const n = Math.max(0, Math.floor(toNum(players) ?? 0));
  const meta = getFormatMeta(format);
  if (meta.matchMode === 'pod4') {
    const fullTables = Math.floor(n / 4);
    const remainder = n % 4;
    return {
      matchMode: 'pod4',
      players: n,
      tables: n > 0 ? Math.ceil(n / 4) : 0,
      fullTables,
      remainder,
      byes: 0,
      recommendedRounds: n >= 8 ? 3 : n >= 4 ? 2 : 0,
      recommendedCut: n >= 16 ? 'Top 4' : null,
    };
  }
  const tables = Math.floor(n / 2);
  return {
    matchMode: '1v1',
    players: n,
    tables,
    fullTables: tables,
    remainder: 0,
    byes: n % 2,
    recommendedRounds: n <= 1 ? 0 : Math.max(3, Math.ceil(Math.log2(n))),
    recommendedCut: n >= 17 ? 'Top 8' : n >= 9 ? 'Top 4' : null,
  };
}

export const ALLOWED_EVENT_TYPES = ['fnm', 'weekly', 'rcq', 'prerelease', 'league', 'special'];

export function calcPrizeUnitPrice(prize, currency = 'eur') {
  if (prize?.kind === 'voucher') {
    const faceValue =
      toNum(prize.faceValue) ?? toNum(prize.marketValue) ?? toNum(prize.manualPrice) ?? 0;
    const marginPct = Math.min(95, Math.max(0, toNum(prize.storeMarginPct) ?? 35));
    const manualCost = toNum(prize.manualCost);
    const unitPrice =
      manualCost !== null ? round2(manualCost) : round2(faceValue * (1 - marginPct / 100));
    return {
      unitPrice,
      priceSource: 'voucher',
      priceKey: null,
      marketPrice: round2(faceValue),
    };
  }

  if (prize?.kind === 'sealed' || prize?.kind === 'raffle') {
    const unitPrice = round2(toNum(prize.manualCost) ?? toNum(prize.manualPrice) ?? 0);
    const scry = getMarketPrice(prize?.prices, currency, prize?.finish || 'nonfoil').price;
    const mv = toNum(prize.marketValue) ?? scry;
    const marketPrice = mv !== null ? round2(mv) : unitPrice;
    return {
      unitPrice,
      priceSource: prize.kind,
      priceKey: null,
      marketPrice,
    };
  }

  const market = getMarketPrice(prize?.prices, currency, prize?.finish || 'nonfoil');
  const manual = toNum(prize?.manualPrice) ?? toNum(prize?.manualCost);
  const explicitMarket = toNum(prize?.marketValue) ?? toNum(prize?.faceValue);
  if (manual !== null) {
    const unitPrice = round2(manual);
    const mv = market.price ?? explicitMarket;
    return {
      unitPrice,
      priceSource: 'manual',
      priceKey: null,
      marketPrice: mv !== null ? round2(mv) : unitPrice,
    };
  }
  if (market.price !== null) {
    const unitPrice = round2(market.price);
    return { unitPrice, priceSource: 'scryfall', priceKey: market.key, marketPrice: unitPrice };
  }
  if (explicitMarket !== null) {
    const unitPrice = round2(explicitMarket);
    return { unitPrice, priceSource: 'manual', priceKey: null, marketPrice: unitPrice };
  }
  return { unitPrice: 0, priceSource: 'missing', priceKey: null, marketPrice: 0 };
}

export function resolveActiveTierCutoff(prizes = [], players = 0) {
  const n = Math.max(0, Math.floor(toNum(players) ?? 0));
  let best = 0;
  for (const item of Array.isArray(prizes) ? prizes : []) {
    if (!item) continue;
    const mp = Math.max(0, Math.floor(toNum(item.minPlayers) ?? 0));
    if (mp > best && mp <= n) best = mp;
  }
  return best;
}

export function roundUpToStep(value, step = 0) {
  const v = Math.max(0, Number.isFinite(value) ? value : 0);
  const s = toNum(step);
  if (!s || s <= 0) return round2(v);
  // Protect against floating point drift like 10.000000000000002 / 5 = 2.0000000000000004
  return round2(Math.ceil(v / s - 1e-9) * s);
}

export function parsePlace(label, players = 0) {
  const nPlayers = Math.max(0, Math.floor(toNum(players) ?? 0));
  const raw = String(label ?? '').trim().toLowerCase();
  if (!nPlayers || !raw) return { kind: 'unknown', from: null, to: null };

  if (/particip|todos/.test(raw)) {
    return { kind: 'all', from: 1, to: nPlayers };
  }
  if (/sorteo/.test(raw)) {
    return { kind: 'raffle', from: 1, to: nPlayers };
  }

  const topMatch = raw.match(/top\s*(\d+)/);
  if (topMatch) {
    const n = Number(topMatch[1]);
    if (n >= 1) return { kind: 'range', from: 1, to: Math.min(n, nPlayers) };
    return { kind: 'unknown', from: null, to: null };
  }

  const rangeMatch = raw.match(/(\d+)\D+(\d+)/);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    const from = Math.max(1, Math.min(a, b));
    const to = Math.min(Math.max(a, b), nPlayers);
    if (from <= to && to >= 1) return { kind: 'range', from, to };
    return { kind: 'unknown', from: null, to: null };
  }

  const singleMatch = raw.match(/(\d+)/);
  if (singleMatch) {
    const n = Number(singleMatch[1]);
    if (n >= 1 && n <= nPlayers) return { kind: 'range', from: n, to: n };
    return { kind: 'unknown', from: null, to: null };
  }

  return { kind: 'unknown', from: null, to: null };
}

export const MAX_PRIZE_MARGIN_PCT = 99;

export function calcPrizeMarginContribution(cost, marginPct = 0) {
  const safeCost = Math.max(0, toNum(cost) ?? 0);
  const rawMargin = toNum(marginPct);
  const safeMarginPct = Math.min(MAX_PRIZE_MARGIN_PCT, Math.max(0, rawMargin ?? 0));
  const marginClamped = rawMargin !== null && rawMargin > MAX_PRIZE_MARGIN_PCT;
  const rawContribution = safeCost / (1 - safeMarginPct / 100);
  return {
    cost: safeCost,
    marginPct: safeMarginPct,
    safeMarginPct,
    marginClamped,
    contribution: round2(rawContribution),
  };
}

export function normalizeProfitMode(mode) {
  if (mode === 'fixedPrizes' || mode === 'fixed-prizes') return 'fixed-prizes';
  if (['fixed', 'percent', 'entry'].includes(mode)) return mode;
  return 'fixed';
}

export function copyTierPrizes(prizes = [], targetMinPlayers, { tierTargets = [], idFactory } = {}) {
  const list = Array.isArray(prizes) ? prizes : [];
  const target = Math.max(0, Math.floor(toNum(targetMinPlayers) ?? 0));
  if (target <= 0) return [...list];

  const positiveCutoffs = new Set([target]);
  for (const item of list) {
    const mp = Math.max(0, Math.floor(toNum(item?.minPlayers) ?? 0));
    if (mp > 0) positiveCutoffs.add(mp);
  }
  for (const t of Array.isArray(tierTargets) ? tierTargets : []) {
    const mp = Math.floor(toNum(t) ?? 0);
    if (mp > 0) positiveCutoffs.add(mp);
  }

  const cutoffs = [0, ...Array.from(positiveCutoffs).sort((a, b) => a - b)];
  const targetIdx = cutoffs.indexOf(target);
  const prevCutoff = targetIdx > 0 ? cutoffs[targetIdx - 1] : 0;

  const existingIds = new Set(list.map((p) => p?.id).filter((id) => id !== undefined && id !== null));
  const makeUniqueId = (item, idx) => {
    let candidate =
      typeof idFactory === 'function'
        ? idFactory(item, idx)
        : `${item?.id || 'prize'}-tier-${target}-${idx}-${Math.random().toString(36).slice(2, 8)}`;
    let attempt = 0;
    while (existingIds.has(candidate)) {
      attempt += 1;
      candidate = `${candidate}-${attempt}`;
    }
    existingIds.add(candidate);
    return candidate;
  };

  const cloned = list
    .filter((item) => item && Math.max(0, Math.floor(toNum(item.minPlayers) ?? 0)) === prevCutoff)
    .map((item, idx) => ({
      ...item,
      id: makeUniqueId(item, idx),
      minPlayers: target,
      fromSimulator: false,
      fromExampleList: false,
      prices: item.prices && typeof item.prices === 'object' ? { ...item.prices } : undefined,
    }));

  return [...list, ...cloned];
}

export function getPlaceMultiplier(label, players) {
  const raw = String(label ?? '').trim().toLowerCase();
  if (!raw || /sorteo/.test(raw)) return 1;
  if (/particip|todos/.test(raw)) {
    if (players === undefined) return 1;
    return Math.max(0, Math.floor(toNum(players) ?? 0));
  }
  const parsed = parsePlace(raw, 1e6);
  if (parsed.kind === 'range' && parsed.from !== null && parsed.to !== null) {
    return Math.max(1, parsed.to - parsed.from + 1);
  }
  return 1;
}


export function formatMoney(amount, currency = 'eur') {
  const value = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat('es-ES', {
      style: 'currency',
      currency: currency === 'usd' ? 'USD' : 'EUR',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency === 'usd' ? '$' : '€'}`;
  }
}
