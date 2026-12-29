// Pure tournament prize & entry fee calculator (shared between Node tests and browser UI).

const toNum = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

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

const ALLOWED_FORMATS = [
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

const ALLOWED_EVENT_TYPES = ['fnm', 'weekly', 'rcq', 'prerelease', 'league', 'special'];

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
  const manual = toNum(prize?.manualPrice);
  if (manual !== null) {
    const unitPrice = round2(manual);
    const mv = market.price ?? toNum(prize?.marketValue);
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
  return { unitPrice: 0, priceSource: 'missing', priceKey: null, marketPrice: 0 };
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

function normalizeProfitMode(mode) {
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

export function calcCedhDistribution(input = {}) {
  const players = Math.max(0, Math.floor(toNum(input.players) ?? 16));
  const entryFee = Math.max(0, toNum(input.entryFee) ?? 15);
  const rounds = Math.max(1, Math.floor(toNum(input.rounds) ?? 4));
  const effPodPrize = toNum(input.podPrize) ?? entryFee;
  const drawRatePct = Math.min(100, Math.max(0, toNum(input.drawRatePct) ?? 0));
  const distributePct = Math.min(200, Math.max(0, toNum(input.distributePct) ?? 100));
  const storeMarginPct = Math.min(95, Math.max(0, toNum(input.storeMarginPct) ?? 0));
  const extraCosts = Math.max(0, toNum(input.extraCosts) ?? 0);
  const topPreset = input.topPreset || 'cedh_top4_55';
  const roundingStep = Math.max(0, toNum(input.roundingStep) ?? 1);

  const grossRevenue = round2(players * entryFee);
  const totalPrizePool = round2(grossRevenue * (distributePct / 100));
  const podsPerRound = players > 0 ? Math.ceil(players / 4) : 0;
  const totalPods = podsPerRound * rounds;
  const wonPods = Math.round(totalPods * (1 - drawRatePct / 100));
  const bountyPool = round2(wonPods * effPodPrize);
  const bountyOverflow = round2(Math.max(0, bountyPool - totalPrizePool));
  const positionPool = round2(Math.max(0, totalPrizePool - bountyPool));

  let defs;
  if (topPreset === 'cedh_top4_40') {
    defs = [
      { place: '1º', from: 1, to: 1, sharePct: 40 },
      { place: '2º-4º', from: 2, to: 4, sharePct: 60 },
    ];
  } else if (topPreset === 'top4_classic') {
    defs = [
      { place: '1º', from: 1, to: 1, sharePct: 45 },
      { place: '2º', from: 2, to: 2, sharePct: 25 },
      { place: '3º-4º', from: 3, to: 4, sharePct: 30 },
    ];
  } else if (topPreset === 'winner_all') {
    defs = [{ place: '1º', from: 1, to: 1, sharePct: 100 }];
  } else {
    defs = [
      { place: '1º', from: 1, to: 1, sharePct: 55 },
      { place: '2º-4º', from: 2, to: 4, sharePct: 45 },
    ];
  }

  const activeDefs = [];
  for (const d of defs) {
    const end = Math.min(d.to, players);
    const recipients = end - d.from + 1;
    if (recipients <= 0) continue;
    activeDefs.push({
      place: d.from === end ? `${d.from}º` : `${d.from}º-${end}º`,
      from: d.from,
      to: end,
      recipients,
      sharePct: d.sharePct,
    });
  }

  const sumPct = activeDefs.reduce((s, d) => s + d.sharePct, 0);
  let allocatedPositionPool = 0;
  const standingsRows = activeDefs.map((d) => {
    const normPct = sumPct > 0 ? (d.sharePct / sumPct) * 100 : 0;
    const rawPerPlayer = (positionPool * (normPct / 100)) / d.recipients;
    const perPlayer =
      roundingStep > 0
        ? round2(Math.floor(rawPerPlayer / roundingStep + 1e-9) * roundingStep)
        : round2(rawPerPlayer);
    const total = round2(perPlayer * d.recipients);
    allocatedPositionPool += total;
    return { place: d.place, recipients: d.recipients, sharePct: round2(normPct), perPlayer, total };
  });
  allocatedPositionPool = round2(allocatedPositionPool);
  const remainder = round2(positionPool - allocatedPositionPool);

  const totalDistributedFace = round2(bountyPool + allocatedPositionPool);
  const storeRealCost = round2(totalDistributedFace * (1 - storeMarginPct / 100));
  const storeNetProfit = round2(grossRevenue - storeRealCost - extraCosts);
  const storeMarginOnRevenuePct =
    grossRevenue > 0 ? round2((storeNetProfit / grossRevenue) * 100) : 0;

  const firstBonus = standingsRows[0]?.perPlayer ?? 0;
  const finalistBonus = standingsRows.length > 1 ? standingsRows[1].perPlayer : null;
  const winMatrix = [];
  for (let wins = 0; wins <= rounds; wins += 1) {
    const bounty = round2(wins * effPodPrize);
    winMatrix.push({
      wins,
      bounty,
      noTop: { total: bounty, net: round2(bounty - entryFee) },
      finalist:
        finalistBonus !== null
          ? { total: round2(bounty + finalistBonus), net: round2(bounty + finalistBonus - entryFee) }
          : null,
      champion: { total: round2(bounty + firstBonus), net: round2(bounty + firstBonus - entryFee) },
    });
  }

  return {
    players,
    entryFee,
    rounds,
    podPrize: effPodPrize,
    drawRatePct,
    grossRevenue,
    totalPrizePool,
    podsPerRound,
    totalPods,
    wonPods,
    bountyPool,
    bountyOverflow,
    positionPool,
    standingsRows,
    allocatedPositionPool,
    remainder,
    totalDistributedFace,
    storeRealCost,
    storeNetProfit,
    storeMarginOnRevenuePct,
    winMatrix,
  };
}

export function calcSwiss1v1Distribution(input = {}) {
  const players = Math.max(0, Math.floor(toNum(input.players) ?? 16));
  const entryFee = Math.max(0, toNum(input.entryFee) ?? 10);
  const autoRounds = calcMatchStructure(players, 'modern').recommendedRounds || 4;
  const rounds = Math.max(1, Math.floor(toNum(input.rounds) ?? autoRounds));
  const winPrize = toNum(input.winPrize) ?? round2(entryFee * 0.25);
  const drawRatePct = Math.min(100, Math.max(0, toNum(input.drawRatePct) ?? 10));
  const distributePct = Math.min(200, Math.max(0, toNum(input.distributePct) ?? 100));
  const storeMarginPct = Math.min(95, Math.max(0, toNum(input.storeMarginPct) ?? 0));
  const extraCosts = Math.max(0, toNum(input.extraCosts) ?? 0);
  const limitedMaterialPerPlayer = Math.max(0, toNum(input.limitedMaterialPerPlayer) ?? 0);
  const topPreset = input.topPreset || 'swiss_top8';
  const roundingStep = Math.max(0, toNum(input.roundingStep) ?? 1);

  const grossRevenue = round2(players * entryFee);
  const limitedMaterialTotal = round2(players * limitedMaterialPerPlayer);
  const totalPrizePool = round2(grossRevenue * (distributePct / 100));
  const matchesPerRound = Math.floor(players / 2);
  const byesPerRound = players % 2;
  const totalMatches = matchesPerRound * rounds;
  const decidedMatches = Math.round(totalMatches * (1 - drawRatePct / 100));
  const bountyPool = round2(decidedMatches * winPrize);
  const bountyOverflow = round2(Math.max(0, bountyPool - totalPrizePool));
  const positionPool = round2(Math.max(0, totalPrizePool - bountyPool));

  let defs;
  if (topPreset === 'none') {
    defs = [];
  } else if (topPreset === 'winner_all') {
    defs = [{ place: '1º', from: 1, to: 1, sharePct: 100 }];
  } else if (topPreset === 'swiss_top4') {
    defs = [
      { place: '1º', from: 1, to: 1, sharePct: 45 },
      { place: '2º', from: 2, to: 2, sharePct: 25 },
      { place: '3º-4º', from: 3, to: 4, sharePct: 30 },
    ];
  } else {
    defs = [
      { place: '1º', from: 1, to: 1, sharePct: 35 },
      { place: '2º', from: 2, to: 2, sharePct: 20 },
      { place: '3º-4º', from: 3, to: 4, sharePct: 25 },
      { place: '5º-8º', from: 5, to: 8, sharePct: 20 },
    ];
  }

  const activeDefs = [];
  for (const d of defs) {
    const end = Math.min(d.to, players);
    const recipients = end - d.from + 1;
    if (recipients <= 0) continue;
    activeDefs.push({
      place: d.from === end ? `${d.from}º` : `${d.from}º-${end}º`,
      from: d.from,
      to: end,
      recipients,
      sharePct: d.sharePct,
    });
  }

  const sumPct = activeDefs.reduce((s, d) => s + d.sharePct, 0);
  let allocatedPositionPool = 0;
  const standingsRows = activeDefs.map((d) => {
    const normPct = sumPct > 0 ? (d.sharePct / sumPct) * 100 : 0;
    const rawPerPlayer = (positionPool * (normPct / 100)) / d.recipients;
    const perPlayer =
      roundingStep > 0
        ? round2(Math.floor(rawPerPlayer / roundingStep + 1e-9) * roundingStep)
        : round2(rawPerPlayer);
    const total = round2(perPlayer * d.recipients);
    allocatedPositionPool += total;
    return { place: d.place, recipients: d.recipients, sharePct: round2(normPct), perPlayer, total };
  });
  allocatedPositionPool = round2(allocatedPositionPool);
  const remainder = round2(positionPool - allocatedPositionPool);

  const totalDistributedFace = round2(bountyPool + allocatedPositionPool);
  const storeRealCost = round2(totalDistributedFace * (1 - storeMarginPct / 100));
  const storeNetProfit = round2(grossRevenue - storeRealCost - extraCosts - limitedMaterialTotal);
  const storeMarginOnRevenuePct =
    grossRevenue > 0 ? round2((storeNetProfit / grossRevenue) * 100) : 0;

  const firstBonus = standingsRows[0]?.perPlayer ?? 0;
  const topCutBonus =
    standingsRows.length > 2
      ? standingsRows[2].perPlayer
      : standingsRows.length > 1
        ? standingsRows[1].perPlayer
        : null;
  const recordMatrix = [];
  for (let wins = 0; wins <= rounds; wins += 1) {
    const bounty = round2(wins * winPrize);
    recordMatrix.push({
      wins,
      record: `${wins}-${rounds - wins}`,
      bounty,
      noTop: { total: bounty, net: round2(bounty - entryFee) },
      topCut:
        topCutBonus !== null
          ? { total: round2(bounty + topCutBonus), net: round2(bounty + topCutBonus - entryFee) }
          : null,
      champion:
        standingsRows.length > 0
          ? { total: round2(bounty + firstBonus), net: round2(bounty + firstBonus - entryFee) }
          : null,
    });
  }

  return {
    players,
    entryFee,
    rounds,
    winPrize,
    drawRatePct,
    grossRevenue,
    limitedMaterialPerPlayer,
    limitedMaterialTotal,
    totalPrizePool,
    matchesPerRound,
    byesPerRound,
    totalMatches,
    decidedMatches,
    bountyPool,
    bountyOverflow,
    positionPool,
    standingsRows,
    allocatedPositionPool,
    remainder,
    totalDistributedFace,
    storeRealCost,
    storeNetProfit,
    storeMarginOnRevenuePct,
    recordMatrix,
  };
}

export function calcPayouts(prizeItems = [], players = 0, entryFee = 0) {
  const nPlayers = Math.max(0, Math.floor(toNum(players) ?? 0));
  const fee = Math.max(0, Number.isFinite(entryFee) ? entryFee : 0);

  if (nPlayers <= 0) {
    return {
      positions: [],
      groups: [],
      paidPlayers: 0,
      recoverEntryCount: 0,
      expectedValue: 0,
      expectedNet: 0,
      unassignedValue: 0,
      raffleUnits: 0,
      rafflePoolMarket: 0,
      raffleExpectedValue: 0,
      estimatedWinners: 0,
      feelGoodPct: 0,
    };
  }

  const buckets = new Array(nPlayers).fill(0);
  let assignedTotal = 0;
  let unassignedValue = 0;
  let rafflePoolMarket = 0;
  let raffleUnits = 0;

  for (const item of Array.isArray(prizeItems) ? prizeItems : []) {
    const parsed = parsePlace(item?.place, nPlayers);
    const isRaffle =
      parsed.kind === 'raffle' || (item?.kind === 'raffle' && parsed.kind === 'unknown');
    let val = toNum(item?.marketLineTotal) ?? toNum(item?.lineTotal);
    if (val === null) {
      const qty = Math.max(1, Math.floor(toNum(item?.qty) ?? 1));
      const unit =
        toNum(item?.marketUnit) ??
        toNum(item?.unitPrice) ??
        toNum(item?.manualPrice) ??
        calcPrizeUnitPrice(item).marketPrice;
      const mult = parsed.kind === 'all' ? nPlayers : getPlaceMultiplier(item?.place, nPlayers);
      val = round2(unit * qty * mult);
    }
    if (val <= 0) continue;
    if (isRaffle) {
      rafflePoolMarket += val;
      raffleUnits += Math.max(1, Math.floor(toNum(item?.qty) ?? 1));
      continue;
    }
    if (parsed.kind === 'unknown' || parsed.from === null || parsed.to === null) {
      unassignedValue += val;
      continue;
    }
    const count = parsed.to - parsed.from + 1;
    const share = val / count;
    for (let pos = parsed.from; pos <= parsed.to; pos += 1) {
      buckets[pos - 1] += share;
    }
    assignedTotal += val;
  }

  const positions = buckets.map((rawVal, idx) => {
    const value = round2(rawVal);
    const net = round2(value - fee);
    const roiPct = fee > 0 ? round2(((value - fee) / fee) * 100) : null;
    return { position: idx + 1, value, net, roiPct };
  });

  const groups = [];
  for (const pos of positions) {
    const prev = groups[groups.length - 1];
    if (prev && Math.abs(prev.value - pos.value) <= 0.005) {
      prev.to = pos.position;
    } else {
      groups.push({
        from: pos.position,
        to: pos.position,
        value: pos.value,
        net: pos.net,
        roiPct: pos.roiPct,
      });
    }
  }

  const paidPlayers = positions.filter((p) => p.value > 0).length;
  const recoverEntryCount =
    fee > 0 ? positions.filter((p) => p.value + 1e-9 >= fee).length : nPlayers;
  const estimatedWinners = Math.min(nPlayers, paidPlayers + raffleUnits);
  const feelGoodPct = round2((estimatedWinners / nPlayers) * 100);
  const raffleExpectedValue = round2(rafflePoolMarket / nPlayers);
  const expectedValue = round2((assignedTotal + rafflePoolMarket) / nPlayers);
  const expectedNet = round2(expectedValue - fee);

  return {
    positions,
    groups,
    paidPlayers,
    recoverEntryCount,
    expectedValue,
    expectedNet,
    unassignedValue: round2(unassignedValue),
    raffleUnits,
    rafflePoolMarket: round2(rafflePoolMarket),
    raffleExpectedValue,
    estimatedWinners,
    feelGoodPct,
  };
}

export function calcBreakEvenSeries({ totalCost = 0, entryFees = [], maxPlayers = 24 } = {}) {
  const cost = Math.max(0, Number.isFinite(totalCost) ? totalCost : 0);
  const maxN = Math.max(0, Math.floor(toNum(maxPlayers) ?? 0));
  const fees = Array.isArray(entryFees) ? entryFees : [];

  return fees.map((rawFee) => {
    const fee = round2(Math.max(0, Number.isFinite(rawFee) ? rawFee : 0));
    const breakEven = cost <= 0 ? 0 : fee > 0 ? Math.ceil(cost / fee - 1e-9) : null;
    const points = [];
    for (let n = 0; n <= maxN; n += 1) {
      const revenue = round2(fee * n);
      points.push({
        players: n,
        revenue,
        profit: round2(revenue - cost),
      });
    }
    return { fee, breakEven, points };
  });
}

export function calcCostAtPlayers(
  prizeItems = [],
  extraCosts = 0,
  players = 0,
  perPlayerMaterialCost = 0
) {
  const n = Math.max(0, Math.floor(toNum(players) ?? 0));
  const extra = toNum(extraCosts) ?? 0;
  const material = Math.max(0, toNum(perPlayerMaterialCost) ?? 0);
  let sum = extra + round2(material * n);
  for (const item of Array.isArray(prizeItems) ? prizeItems : []) {
    const mp = Math.max(0, Math.floor(toNum(item?.minPlayers) ?? 0));
    if (mp <= n) {
      const explicitUnit = toNum(item?.unitPrice);
      let resolvedUnitPrice = explicitUnit;
      if (resolvedUnitPrice === null) {
        const computed = calcPrizeUnitPrice(item);
        if (computed.priceSource !== 'missing' || toNum(item?.lineTotal) === null) {
          resolvedUnitPrice = computed.unitPrice;
        }
      }
      const qty = Math.max(1, Math.floor(toNum(item?.qty) ?? 1));
      const parsed = parsePlace(item?.place, Math.max(n, 1));
      if (parsed.kind === 'all') {
        sum +=
          resolvedUnitPrice !== null
            ? round2(resolvedUnitPrice * qty * n)
            : (toNum(item?.lineTotal) ?? 0);
      } else {
        sum +=
          toNum(item?.lineTotal) ??
          round2((resolvedUnitPrice ?? 0) * qty * getPlaceMultiplier(item?.place, n));
      }
    }
  }
  return round2(sum);
}

export function calcProfitTargetAdvice(result = {}) {
  const profitMode = result.profitMode;
  const targetProfit = toNum(result.targetProfit) ?? 0;
  const targetProfitPct = toNum(result.targetProfitPct) ?? 0;
  const totalCost = toNum(result.totalCost) ?? 0;
  const extraCosts = toNum(result.extraCosts) ?? 0;
  const prizeMarketTotal = toNum(result.prizeMarketTotal) ?? 0;
  const actualRevenue = toNum(result.actualRevenue) ?? 0;
  const playerReturnPct = toNum(result.playerReturnPct) ?? 0;
  const currency = result.currency === 'usd' ? 'usd' : 'eur';

  const active =
    (profitMode === 'fixed' && targetProfit > 0) ||
    (profitMode === 'percent' && targetProfitPct > 0);
  if (!active) return null;

  const goalProfit =
    profitMode === 'fixed' ? targetProfit : round2(totalCost * (targetProfitPct / 100));
  if (goalProfit <= 0) return null;

  const minPrizeMarket = round2(goalProfit * 2.0);
  const idealPrizeMarket = round2(goalProfit * 2.8);
  const recommendedPrizeBudget = round2(Math.max(0, goalProfit * 2.2 - extraCosts));
  const missingMarket = round2(Math.max(0, minPrizeMarket - prizeMarketTotal));

  let severity = 'ok';
  if (prizeMarketTotal < minPrizeMarket || (actualRevenue > 0 && playerReturnPct < 55)) {
    severity = 'unrealistic';
  } else if (prizeMarketTotal < idealPrizeMarket) {
    severity = 'tight';
  }

  const targetPool = missingMarket > 0 ? missingMarket : Math.max(idealPrizeMarket, prizeMarketTotal);
  const slot1 = round2(targetPool * 0.45);
  const slot2 = round2(targetPool * 0.25);
  const slot34 = round2((targetPool * 0.3) / 2);
  const suggestedSlots = [
    { place: '1º', count: 1, unitMarket: slot1 },
    { place: '2º', count: 1, unitMarket: slot2 },
    { place: '3º-4º', count: 2, unitMarket: slot34 },
  ];
  const stapleRange =
    slot1 < 2
      ? { min: 1, max: 5 }
      : { min: round2(slot1 * 0.65), max: round2(slot1 * 1.25) };

  const estRtp =
    prizeMarketTotal + goalProfit + extraCosts > 0
      ? (prizeMarketTotal / (prizeMarketTotal + goalProfit + extraCosts)) * 100
      : 0;

  let message = '';
  if (severity === 'unrealistic') {
    message = `Con ${formatMoney(prizeMarketTotal, currency)} en premios, pedir ${formatMoney(
      goalProfit,
      currency
    )} de beneficio deja el RTP en ${estRtp.toFixed(1)}% (poco atractivo). Sube los premios a ~${formatMoney(
      minPrizeMarket,
      currency
    )}–${formatMoney(idealPrizeMarket, currency)} PVP o baja el beneficio objetivo.`;
  } else if (severity === 'tight') {
    message = `Margen ajustado: para ${formatMoney(
      goalProfit,
      currency
    )} de beneficio, lo ideal ronda ${formatMoney(idealPrizeMarket, currency)} PVP en premios.`;
  } else {
    message = `Beneficio equilibrado respecto al bote de premios (${formatMoney(
      prizeMarketTotal,
      currency
    )} PVP).`;
  }

  return {
    severity,
    goalProfit,
    minPrizeMarket,
    idealPrizeMarket,
    recommendedPrizeBudget,
    missingMarket,
    suggestedSlots,
    stapleRange,
    message,
  };
}

export function calcCreditPotAvailable({
  revenue = 0,
  distributePct = 100,
  nonVoucherMarketTotal,
  prizes = [],
  players = 0,
  currency = 'eur',
} = {}) {
  const safeRevenue = Math.max(0, toNum(revenue) ?? 0);
  const safeDistributePct = Math.min(200, Math.max(0, toNum(distributePct) ?? 100));
  const grossPoolFace = round2(safeRevenue * (safeDistributePct / 100));
  const nPlayers = Math.max(0, Math.floor(toNum(players) ?? 0));
  const safeCurrency = currency === 'usd' ? 'usd' : 'eur';

  const explicitNonVoucher = toNum(nonVoucherMarketTotal);
  let nonVoucherMarket = 0;
  if (explicitNonVoucher !== null) {
    nonVoucherMarket = explicitNonVoucher;
  } else if (Array.isArray(prizes)) {
    for (const p of prizes) {
      if (!p || p.kind === 'voucher') continue;
      const mp = Math.max(0, Math.floor(toNum(p.minPlayers) ?? 0));
      if (mp > nPlayers) continue;
      const qty = Math.max(1, Math.floor(toNum(p.qty) ?? 1));
      const mult = getPlaceMultiplier(p.place, nPlayers);
      const { marketPrice } = calcPrizeUnitPrice(p, safeCurrency);
      nonVoucherMarket += round2(marketPrice * qty * mult);
    }
  }
  nonVoucherMarket = round2(nonVoucherMarket);

  const availablePoolFace = Math.max(0, round2(grossPoolFace - nonVoucherMarket));
  const poolExcess = round2(Math.max(0, nonVoucherMarket - grossPoolFace));
  const isPoolExhausted = nonVoucherMarket > 0 && nonVoucherMarket >= grossPoolFace - 1e-9;

  return {
    revenue: round2(safeRevenue),
    distributePct: safeDistributePct,
    grossPoolFace,
    nonVoucherMarketTotal: nonVoucherMarket,
    availablePoolFace,
    poolExcess,
    isPoolExhausted,
  };
}

export function calcVoucherDistribution(input = {}) {
  const revenue = Math.max(0, toNum(input.revenue) ?? 0);
  const players = Math.max(0, Math.floor(toNum(input.players) ?? 0));
  const entryFee = Math.max(0, toNum(input.entryFee) ?? 0);
  const distributePct = Math.min(200, Math.max(0, toNum(input.distributePct) ?? 100));
  const storeMarginPct = Math.min(95, Math.max(0, toNum(input.storeMarginPct) ?? 40));
  const extraCosts = Math.max(0, toNum(input.extraCosts) ?? 0);
  const roundingStep = Math.max(0, toNum(input.roundingStep) ?? 1);
  const preset = input.preset || 'top4';

  const pot = calcCreditPotAvailable({
    revenue,
    distributePct,
    nonVoucherMarketTotal:
      input.nonVoucherMarketTotal !== undefined ? input.nonVoucherMarketTotal : input.prizes ? undefined : 0,
    prizes: input.prizes,
    players,
    currency: input.currency,
  });

  const hasDirectPool =
    input.directPoolFace !== undefined &&
    input.directPoolFace !== null &&
    input.directPoolFace !== '';
  const poolFaceValue = hasDirectPool
    ? Math.max(0, round2(toNum(input.directPoolFace) ?? 0))
    : pot.availablePoolFace;
  const grossPoolFace = hasDirectPool ? poolFaceValue : pot.grossPoolFace;
  const nonVoucherMarketTotal = pot.nonVoucherMarketTotal;
  const isPoolExhausted = hasDirectPool
    ? nonVoucherMarketTotal > 0 && nonVoucherMarketTotal >= grossPoolFace - 1e-9
    : pot.isPoolExhausted;
  const poolExcess = hasDirectPool
    ? round2(Math.max(0, nonVoucherMarketTotal - grossPoolFace))
    : pot.poolExcess;

  if (players <= 0) {
    return {
      preset,
      distributePct: pot.distributePct,
      grossPoolFace,
      nonVoucherMarketTotal,
      poolFaceValue,
      isPoolExhausted,
      poolExcess,
      allocatedFace: 0,
      remainderFace: poolFaceValue,
      storeRealCost: 0,
      storeNetProfit: round2(revenue - extraCosts),
      storeMarginOnRevenuePct: revenue > 0 ? round2(((revenue - extraCosts) / revenue) * 100) : 0,
      playerReturnPct: 0,
      rows: [],
    };
  }

  let rawTiers = [];
  if (preset === 'custom' && Array.isArray(input.customShares)) {
    rawTiers = input.customShares
      .map((s) => ({
        place: String(s?.place || '').trim() || '1º',
        recipients: Math.max(1, Math.floor(toNum(s?.recipients) ?? 1)),
        sharePct: Math.max(0, toNum(s?.sharePct) ?? 0),
      }))
      .filter((s) => s.sharePct > 0);
  } else {
    let defs;
    if (preset === 'top3') {
      defs = [
        { place: '1º', from: 1, to: 1, sharePct: 50 },
        { place: '2º', from: 2, to: 2, sharePct: 30 },
        { place: '3º', from: 3, to: 3, sharePct: 20 },
      ];
    } else if (preset === 'swiss_podium') {
      defs = [
        { place: '1º', from: 1, to: 1, sharePct: 50 },
        { place: '2º', from: 2, to: 2, sharePct: 30 },
        { place: '3º-4º', from: 3, to: 4, sharePct: 20 },
      ];
    } else if (preset === 'swiss_top8_rcq') {
      defs = [
        { place: '1º', from: 1, to: 1, sharePct: 35 },
        { place: '2º', from: 2, to: 2, sharePct: 20 },
        { place: '3º-4º', from: 3, to: 4, sharePct: 25 },
        { place: '5º-8º', from: 5, to: 8, sharePct: 20 },
      ];
    } else if (preset === 'swiss_top16') {
      defs = [
        { place: '1º', from: 1, to: 1, sharePct: 28 },
        { place: '2º', from: 2, to: 2, sharePct: 16 },
        { place: '3º-4º', from: 3, to: 4, sharePct: 18 },
        { place: '5º-8º', from: 5, to: 8, sharePct: 20 },
        { place: '9º-16º', from: 9, to: 16, sharePct: 18 },
      ];
    } else if (preset === 'top8') {
      defs = [
        { place: '1º', from: 1, to: 1, sharePct: 34 },
        { place: '2º', from: 2, to: 2, sharePct: 20 },
        { place: '3º-4º', from: 3, to: 4, sharePct: 22 },
        { place: '5º-8º', from: 5, to: 8, sharePct: 24 },
      ];
    } else if (preset === 'topHalf') {
      const k = Math.max(1, Math.floor(players / 2));
      if (k <= 1) {
        defs = [{ place: '1º', from: 1, to: 1, sharePct: 100 }];
      } else if (k === 2) {
        defs = [
          { place: '1º', from: 1, to: 1, sharePct: 60 },
          { place: '2º', from: 2, to: 2, sharePct: 40 },
        ];
      } else if (k <= 4) {
        defs = [
          { place: '1º', from: 1, to: 1, sharePct: 45 },
          { place: '2º', from: 2, to: 2, sharePct: 25 },
          { place: '3º-4º', from: 3, to: 4, sharePct: 30 },
        ];
      } else {
        defs = [
          { place: '1º', from: 1, to: 1, sharePct: 30 },
          { place: '2º', from: 2, to: 2, sharePct: 20 },
          { place: '3º-4º', from: 3, to: 4, sharePct: 20 },
          { place: `5º-${k}º`, from: 5, to: k, sharePct: 30 },
        ];
      }
    } else {
      defs = [
        { place: '1º', from: 1, to: 1, sharePct: 45 },
        { place: '2º', from: 2, to: 2, sharePct: 25 },
        { place: '3º-4º', from: 3, to: 4, sharePct: 30 },
      ];
    }

    for (const d of defs) {
      const end = Math.min(d.to, players);
      const recipients = end - d.from + 1;
      if (recipients <= 0) continue;
      const place = d.from === end ? `${d.from}º` : `${d.from}º-${end}º`;
      rawTiers.push({ place, recipients, sharePct: d.sharePct });
    }
  }

  const totalPct = rawTiers.reduce((s, t) => s + t.sharePct, 0);
  const costFactor = 1 - storeMarginPct / 100;
  let allocatedFace = 0;

  const rows = rawTiers.map((t) => {
    const normPct = totalPct > 0 ? (t.sharePct / totalPct) * 100 : 0;
    const rawPerPlayer = (poolFaceValue * (normPct / 100)) / t.recipients;
    const perPlayerFace =
      roundingStep > 0
        ? round2(Math.floor(rawPerPlayer / roundingStep + 1e-9) * roundingStep)
        : round2(rawPerPlayer);
    const totalFace = round2(perPlayerFace * t.recipients);
    const perPlayerCost = round2(perPlayerFace * costFactor);
    const totalCost = round2(totalFace * costFactor);
    const netVsEntry = round2(perPlayerFace - entryFee);
    allocatedFace += totalFace;
    return {
      place: t.place,
      recipients: t.recipients,
      sharePct: round2(normPct),
      perPlayerFace,
      totalFace,
      perPlayerCost,
      totalCost,
      netVsEntry,
    };
  });

  allocatedFace = round2(allocatedFace);
  const remainderFace = round2(poolFaceValue - allocatedFace);
  const storeRealCost = round2(allocatedFace * costFactor);
  const storeNetProfit = round2(revenue - storeRealCost - extraCosts);
  const storeMarginOnRevenuePct = revenue > 0 ? round2((storeNetProfit / revenue) * 100) : 0;
  const playerReturnPct = revenue > 0 ? round2((allocatedFace / revenue) * 100) : 0;

  return {
    preset,
    distributePct: pot.distributePct,
    grossPoolFace,
    nonVoucherMarketTotal,
    poolFaceValue,
    isPoolExhausted,
    poolExcess,
    allocatedFace,
    remainderFace,
    storeRealCost,
    storeNetProfit,
    storeMarginOnRevenuePct,
    playerReturnPct,
    rows,
  };
}

export function solveCreditTournamentEquilibrium(input = {}) {
  const players = Math.max(0, Math.floor(toNum(input.players) ?? 16));
  const basePlayers =
    toNum(input.basePlayers) !== null ? Math.max(0, Math.floor(toNum(input.basePlayers))) : players;
  const profitMode = normalizeProfitMode(input.profitMode);
  const targetProfit = Math.max(0, toNum(input.targetProfit) ?? 0);
  const targetProfitPct = Math.max(0, toNum(input.targetProfitPct) ?? 0);
  const fixedEntryFee = Math.max(0, toNum(input.fixedEntryFee) ?? 0);
  const fixedBaseCost = Math.max(0, toNum(input.fixedBaseCost) ?? 0);
  const fixedActiveCost = Math.max(0, toNum(input.fixedActiveCost) ?? 0);
  const distributePct = Math.min(200, Math.max(0, toNum(input.distributePct) ?? 100));
  const nonVoucherMarketTotal = Math.max(0, round2(toNum(input.nonVoucherMarketTotal) ?? 0));
  const storeMarginPct = Math.min(95, Math.max(0, toNum(input.storeMarginPct) ?? 40));
  const entryRoundingStep = Math.max(0, toNum(input.entryRoundingStep) ?? 1);
  const voucherRoundingStep = Math.max(0, toNum(input.voucherRoundingStep) ?? 1);
  const preset = input.preset || 'top4';
  const customShares = Array.isArray(input.customShares) ? input.customShares : null;

  const d = distributePct / 100;
  const m = storeMarginPct / 100;
  const c = 1 - m;
  const maxProfitPct = c * d > 0 ? round2((1 / (c * d) - 1) * 100) : 9999;

  let feasible = true;
  let reason = null;
  let rawEntryFee = 0;
  let entryFee = 0;

  if (profitMode === 'entry' || profitMode === 'fixed-prizes') {
    rawEntryFee = round2(fixedEntryFee);
    entryFee = rawEntryFee;
  } else if (profitMode === 'fixed') {
    const denom = 1 - c * d;
    if (denom <= 1e-6) {
      feasible = false;
      reason = storeMarginPct <= 0 ? 'zero_store_margin' : 'pot_exceeds_margin';
      rawEntryFee = basePlayers > 0 ? round2((fixedBaseCost + targetProfit) / basePlayers) : 0;
      entryFee = basePlayers > 0 ? roundUpToStep(rawEntryFee, entryRoundingStep) : 0;
    } else {
      let reqBaseRev = Math.max(
        0,
        (fixedBaseCost + targetProfit - c * nonVoucherMarketTotal) / denom
      );
      if (d * reqBaseRev <= nonVoucherMarketTotal) {
        reqBaseRev = fixedBaseCost + targetProfit;
      }
      rawEntryFee = basePlayers > 0 ? round2(reqBaseRev / basePlayers) : 0;
      entryFee = basePlayers > 0 ? roundUpToStep(reqBaseRev / basePlayers, entryRoundingStep) : 0;
    }
  } else {
    const p = targetProfitPct / 100;
    const denom = 1 - c * d * (1 + p);
    if (denom <= 1e-6) {
      feasible = false;
      reason = 'margin_exceeds_cap';
      rawEntryFee = round2(fixedEntryFee || 10);
      entryFee = basePlayers > 0 ? roundUpToStep(rawEntryFee, entryRoundingStep) : 0;
    } else if (fixedBaseCost <= 0 && nonVoucherMarketTotal <= 0) {
      feasible = true;
      reason = 'zero_fixed_cost';
      rawEntryFee = round2(fixedEntryFee || 10);
      entryFee = basePlayers > 0 ? roundUpToStep(rawEntryFee, entryRoundingStep) : 0;
    } else {
      let reqBaseRev = Math.max(
        0,
        ((fixedBaseCost - c * nonVoucherMarketTotal) * (1 + p)) / denom
      );
      if (d * reqBaseRev <= nonVoucherMarketTotal) {
        reqBaseRev = fixedBaseCost * (1 + p);
      }
      rawEntryFee = basePlayers > 0 ? round2(reqBaseRev / basePlayers) : 0;
      entryFee = basePlayers > 0 ? roundUpToStep(reqBaseRev / basePlayers, entryRoundingStep) : 0;
    }
  }

  const actualRevenue = round2(entryFee * players);
  const sim = calcVoucherDistribution({
    revenue: actualRevenue,
    distributePct,
    nonVoucherMarketTotal,
    players,
    entryFee,
    storeMarginPct,
    extraCosts: fixedActiveCost,
    roundingStep: voucherRoundingStep,
    preset,
    customShares,
  });

  return {
    feasible,
    reason,
    maxProfitPct,
    rawEntryFee,
    entryFee,
    actualRevenue,
    distributePct,
    grossPoolFace: sim.grossPoolFace,
    nonVoucherMarketTotal: sim.nonVoucherMarketTotal,
    poolFaceValue: sim.poolFaceValue,
    isPoolExhausted: sim.isPoolExhausted,
    poolExcess: sim.poolExcess,
    storeMarginPct,
    sim,
  };
}

export function buildCreditPrizeItems(rows = [], storeMarginPct = 40, currency = 'eur', players) {
  const safeMargin = Math.min(95, Math.max(0, toNum(storeMarginPct) ?? 40));
  return rows
    .filter((row) => row && Number(row.perPlayerFace) > 0)
    .map((row, idx) => {
      const mult = getPlaceMultiplier(row.place, players);
      const recipients = Math.max(1, Math.floor(toNum(row.recipients) ?? 1));
      const isAllPlace = /particip|todos/i.test(String(row.place ?? '').trim());
      const qty = isAllPlace ? 1 : mult === recipients ? 1 : recipients;
      return {
        id: `credit-${idx}-${row.place}`,
        kind: 'voucher',
        fromSimulator: true,
        name: `Vale tienda (${formatMoney(row.perPlayerFace, currency)})`,
        setName: '',
        setCode: '',
        imageSmall: '',
        imageUrl: '',
        finish: 'nonfoil',
        place: row.place,
        qty,
        minPlayers: 0,
        faceValue: Number(row.perPlayerFace),
        storeMarginPct: safeMargin,
        prices: { eur: null, eur_foil: null, usd: null, usd_foil: null },
      };
    });
}

export const CEDH_TOP_STAPLE_NAMES = [
  // Fast mana, tutors, free interaction, engines, wincons & fetchlands (low/mid -> high)
  'Sol Ring',
  'Arcane Signet',
  'Lotus Petal',
  'Mental Misstep',
  'Swan Song',
  "An Offer You Can't Refuse",
  'Silence',
  'Red Elemental Blast',
  'Pyroblast',
  'Veil of Summer',
  'Swords to Plowshares',
  'Chain of Vapor',
  'Mystic Remora',
  'Mystical Tutor',
  'Worldly Tutor',
  'Gamble',
  'Underworld Breach',
  "Thassa's Oracle",
  'Tainted Pact',
  'Demonic Consultation',
  'Ad Nauseam',
  'Necropotence',
  'Drannith Magistrate',
  'Grand Abolisher',
  'Lotho, Corrupt Shirriff',
  'Talion, the Kindly Lord',
  'Pollywog Prodigy',
  'Valley Floodcaller',
  'Windswept Heath',
  'Flooded Strand',
  'Bloodstained Mire',
  'Wooded Foothills',
  'Polluted Delta',
  'Marsh Flats',
  'Arid Mesa',
  'Esper Sentinel',
  'Ranger-Captain of Eos',
  'Flusterstorm',
  'Pact of Negation',
  'Mindbreak Trap',
  'Opposition Agent',
  'Ragavan, Nimble Pilferer',
  'Misty Rainforest',
  'Scalding Tarn',
  'Verdant Catacombs',
  'Boseiju, Who Endures',
  'Otawara, Soaring City',
  "Urza's Saga",
  'City of Brass',
  'Mana Confluence',
  'Gemstone Caverns',
  'Enlightened Tutor',
  'Cyclonic Rift',
  'Orcish Bowmasters',
  'Rhystic Study',
  'Vampiric Tutor',
  'Demonic Tutor',
  'Force of Negation',
  'Fierce Guardianship',
  'Deadly Rollick',
  'Deflecting Swat',
  'Force of Will',
  'Mana Vault',
  'Mox Amber',
  'The One Ring',
  'Mox Opal',
  'Chrome Mox',
  'Imperial Seal',
  'Ancient Tomb',
  // Reserved List cEDH staples (included only when includeReserved === true, +20% surcharge)
  'Copy Artifact',
  'Transmute Artifact',
  "Yawgmoth's Will",
  'Intuition',
  'Gilded Drake',
  'Scrubland',
  'Plateau',
  'Savannah',
  'Taiga',
  'Wheel of Fortune',
  'Underground Sea',
  'Bayou',
  'Badlands',
  'Grim Monolith',
  'Tropical Island',
  'Tundra',
  "Lion's Eye Diamond",
  'Volcanic Island',
  'Mox Diamond',
  "Gaea's Cradle",
];

const CEDH_STAPLE_SET = new Set(CEDH_TOP_STAPLE_NAMES.map((n) => n.toLowerCase()));

export function isCedhStaple(cardOrName) {
  const name = typeof cardOrName === 'string' ? cardOrName : cardOrName?.name;
  return !!name && CEDH_STAPLE_SET.has(String(name).trim().toLowerCase());
}

export function isOldOrReservedCard(card) {
  const isReserved = !!card?.reserved;
  const rawYear = card?.releasedAt ? String(card.releasedAt).slice(0, 4) : '';
  const year = rawYear ? Number(rawYear) : NaN;
  const isOld = Number.isFinite(year) && year > 0 && year <= 2003;
  return { isReserved, isOld, hasSurcharge: isReserved || isOld };
}

export function calcExampleCardCost(card, currency = 'eur') {
  const market = getMarketPrice(card?.prices, currency, 'nonfoil');
  const marketPrice = market.price !== null ? round2(market.price) : 0;
  const flags = isOldOrReservedCard(card);
  const surchargePct = flags.hasSurcharge ? 20 : 0;
  const effectiveCost = flags.hasSurcharge ? round2(marketPrice * 1.2) : marketPrice;
  return {
    marketPrice,
    effectiveCost,
    surchargePct,
    isReserved: flags.isReserved,
    isOld: flags.isOld,
    hasSurcharge: flags.hasSurcharge,
  };
}

export function buildFormatExampleLists({
  format = 'commander',
  cards = [],
  cedhCards = null,
  metaMap = null,
  revenue = 0,
  players = 16,
  entryFee = 15,
  budgetPct = 85,
  includeReserved = false,
  extraCosts = 0,
  limitedMaterialTotal = 0,
  currency = 'eur',
  variantSeed = 0,
} = {}) {
  const formatMeta = getFormatMeta(format);
  const allowRl = formatMeta.hasReservedList && !!includeReserved;
  const pct = Math.min(200, Math.max(0, toNum(budgetPct) ?? 85));
  const rev = Math.max(0, toNum(revenue) ?? 0);
  const extra = Math.max(0, toNum(extraCosts) ?? 0);
  const matTotal = Math.max(0, toNum(limitedMaterialTotal) ?? 0);
  const nPlayers = Math.max(0, Math.floor(toNum(players) ?? 16));
  const seed = Math.max(0, Math.floor(toNum(variantSeed) ?? 0));
  const targetBudget = round2(rev * (pct / 100));

  const lookupMetaPct = (cardName) => {
    if (!(metaMap instanceof Map) || !metaMap.size) return null;
    const fullKey = String(cardName || '').trim().toLowerCase();
    const hit = metaMap.get(fullKey) || metaMap.get(fullKey.split(' // ')[0].trim());
    return hit && Number.isFinite(Number(hit.metaPct)) ? Number(hit.metaPct) : null;
  };

  const buildPool = (rawList) => {
    const seenNames = new Set();
    const out = [];
    for (const card of Array.isArray(rawList) ? rawList : []) {
      if (!card || !card.name) continue;
      const key = String(card.name).trim().toLowerCase();
      if (!key || seenNames.has(key)) continue;
      const costInfo = calcExampleCardCost(card, currency);
      if (costInfo.marketPrice <= 0) continue;
      if (!allowRl && costInfo.isReserved) continue;
      seenNames.add(key);
      out.push({ card, ...costInfo, metaPct: lookupMetaPct(card.name) });
    }
    return out;
  };

  const generalPool = buildPool(cards);
  const rawCedhSource = Array.isArray(cedhCards)
    ? cedhCards
    : (Array.isArray(cards) ? cards : []).filter((c) => isCedhStaple(c));
  const rawCedhPool = buildPool(rawCedhSource);
  const cedhPool = rawCedhPool.length >= 3 ? rawCedhPool : generalPool;

  const pickForSlot = (activePool, targetUnit, maxUnit, usedNames, preferReserved, listSalt) => {
    if (maxUnit <= 0) return null;
    const eligible = activePool.filter(
      (c) => !usedNames.has(c.card.name.toLowerCase()) && c.effectiveCost <= maxUnit + 1e-9
    );
    if (!eligible.length) return null;

    const scored = eligible.map((c) => {
      const dist = Math.abs(c.effectiveCost - targetUnit) / Math.max(1, targetUnit);
      const rlBonus = preferReserved && allowRl && c.isReserved ? -0.35 : 0;
      const metaBonus =
        formatMeta.matchMode === '1v1' && c.metaPct > 0
          ? -Math.min(0.45, (c.metaPct / 100) * 0.9)
          : 0;
      return { c, score: dist + rlBonus + metaBonus };
    });
    scored.sort((a, b) => a.score - b.score);

    const windowSize = Math.min(
      scored.length,
      Math.max(1, Math.min(5, scored.filter((x) => x.score <= scored[0].score + 0.45).length))
    );
    const idx = (seed + listSalt) % windowSize;
    return scored[idx].c;
  };

  const templates =
    formatMeta.matchMode === 'pod4'
      ? [
          {
            id: 'pod_final',
            category: 'commander',
            isCedh: false,
            name: 'Pod Final · Top 4',
            subtitle: 'Alta recompensa en la mesa final',
            slots: [
              { place: '1º', weight: 0.45, qty: 1, maxRecipients: 1, preferRl: true },
              { place: '2º', weight: 0.25, qty: 1, maxRecipients: 2, preferRl: true },
              { place: '3º-4º', weight: 0.3, qty: 1, maxRecipients: 4, preferRl: false },
            ],
          },
          {
            id: 'balanced_raffle',
            category: 'commander',
            isCedh: false,
            name: 'Equilibrada · Top 4 + Sorteo',
            subtitle: 'Mesa final + incentivo para todos',
            slots: [
              { place: '1º', weight: 0.36, qty: 1, maxRecipients: 1, preferRl: true },
              { place: '2º', weight: 0.22, qty: 1, maxRecipients: 2, preferRl: true },
              { place: '3º-4º', weight: 0.24, qty: 1, maxRecipients: 4, preferRl: false },
              { place: 'Sorteo', weight: 0.18, qty: 2, maxRecipients: 1, preferRl: false },
            ],
          },
          {
            id: 'wide_pods',
            category: 'commander',
            isCedh: false,
            name: 'Reparto Amplio · Top 8',
            subtitle: 'Premia dos mesas completas',
            slots: [
              { place: '1º', weight: 0.28, qty: 1, maxRecipients: 1, preferRl: true },
              { place: '2º', weight: 0.18, qty: 1, maxRecipients: 2, preferRl: true },
              { place: '3º-4º', weight: 0.22, qty: 1, maxRecipients: 4, preferRl: false },
              { place: '5º-8º', weight: 0.32, qty: 1, maxRecipients: 8, preferRl: false },
            ],
          },
          {
            id: 'cedh_pod_final',
            category: 'cedh',
            isCedh: true,
            name: 'cEDH · Mesa Final (55/15/15/15)',
            subtitle: 'Staple top al campeón y 3 staples iguales para 2º-4º',
            slots: [
              { place: '1º', weight: 0.55, qty: 1, maxRecipients: 1, preferRl: true },
              { place: '2º-4º', weight: 0.45, qty: 1, maxRecipients: 4, preferRl: false },
            ],
          },
          {
            id: 'cedh_top8_meta',
            category: 'cedh',
            isCedh: true,
            name: 'cEDH · Pod Final + Semifinalistas',
            subtitle: 'Premios meta cEDH para Top 4 y staples jugables en 5º-8º',
            slots: [
              { place: '1º', weight: 0.34, qty: 1, maxRecipients: 1, preferRl: true },
              { place: '2º', weight: 0.22, qty: 1, maxRecipients: 2, preferRl: true },
              { place: '3º-4º', weight: 0.24, qty: 1, maxRecipients: 4, preferRl: false },
              { place: '5º-8º', weight: 0.2, qty: 1, maxRecipients: 8, preferRl: false },
            ],
          },
        ]
      : [
          {
            id: 'top4_classic',
            category: '1v1',
            isCedh: false,
            name: 'Top 4 Semanal (45/25/15/15)',
            subtitle: `Ideal para FNM o semanal ${formatMeta.label} de 8–16 jug.`,
            slots: [
              { place: '1º', weight: 0.45, qty: 1, maxRecipients: 1, preferRl: true },
              { place: '2º', weight: 0.25, qty: 1, maxRecipients: 2, preferRl: true },
              { place: '3º-4º', weight: 0.3, qty: 1, maxRecipients: 4, preferRl: false },
            ],
          },
          {
            id: 'top8_rcq',
            category: '1v1',
            isCedh: false,
            name: 'Top 8 Competitivo / RCQ (35/20/25/20)',
            subtitle: `Reparto estándar de eliminatoria Top 8 en ${formatMeta.label}`,
            slots: [
              { place: '1º', weight: 0.35, qty: 1, maxRecipients: 1, preferRl: true },
              { place: '2º', weight: 0.2, qty: 1, maxRecipients: 2, preferRl: true },
              { place: '3º-4º', weight: 0.25, qty: 1, maxRecipients: 4, preferRl: false },
              { place: '5º-8º', weight: 0.2, qty: 1, maxRecipients: 8, preferRl: false },
            ],
          },
          {
            id: 'top4_raffle',
            category: '1v1',
            isCedh: false,
            name: 'Top 4 + Sorteo',
            subtitle: 'Premia al Top 4 y añade dos incentivos al sorteo',
            slots: [
              { place: '1º', weight: 0.36, qty: 1, maxRecipients: 1, preferRl: true },
              { place: '2º', weight: 0.22, qty: 1, maxRecipients: 2, preferRl: true },
              { place: '3º-4º', weight: 0.24, qty: 1, maxRecipients: 4, preferRl: false },
              { place: 'Sorteo', weight: 0.18, qty: 2, maxRecipients: 1, preferRl: false },
            ],
          },
          {
            id: 'podium_8',
            category: '1v1',
            isCedh: false,
            name: 'Podio 8 Jugadores (50/30/20)',
            subtitle: 'Reparto concentrado para eventos compactos 1v1',
            slots: [
              { place: '1º', weight: 0.5, qty: 1, maxRecipients: 1, preferRl: true },
              { place: '2º', weight: 0.3, qty: 1, maxRecipients: 2, preferRl: false },
              { place: '3º', weight: 0.2, qty: 1, maxRecipients: 3, preferRl: false },
            ],
          },
        ];

  const lists = templates.map((tpl, tIdx) => {
    const activePool = tpl.isCedh ? cedhPool : generalPool;
    const usedNames = new Set();
    const items = [];
    let totalMarket = 0;
    let totalEffectiveCost = 0;
    let surchargeTotal = 0;
    let hasReserved = false;
    let hasOld = false;

    const activeSlots = tpl.slots.filter((s) => nPlayers >= s.maxRecipients || s.place === 'Sorteo');
    const weightSum = activeSlots.reduce((s, x) => s + x.weight, 0) || 1;
    let remaining = targetBudget;

    for (let sIdx = 0; sIdx < activeSlots.length; sIdx += 1) {
      const slot = activeSlots[sIdx];
      const placeMult = getPlaceMultiplier(slot.place, nPlayers);
      const totalQty = slot.qty * placeMult;
      const slotBudget = round2(targetBudget * (slot.weight / weightSum));
      const targetUnit = slotBudget / totalQty;
      const maxUnit = Math.min(remaining, Math.max(slotBudget * 1.15, slotBudget)) / totalQty;
      const picked = pickForSlot(
        activePool,
        targetUnit,
        maxUnit,
        usedNames,
        slot.preferRl,
        tIdx * 3 + sIdx
      );
      if (!picked) continue;

      usedNames.add(picked.card.name.toLowerCase());
      const marketLineTotal = round2(picked.marketPrice * totalQty);
      const effectiveLineTotal = round2(picked.effectiveCost * totalQty);
      if (effectiveLineTotal > remaining + 1e-9) continue;

      remaining = round2(Math.max(0, remaining - effectiveLineTotal));
      totalMarket = round2(totalMarket + marketLineTotal);
      totalEffectiveCost = round2(totalEffectiveCost + effectiveLineTotal);
      surchargeTotal = round2(surchargeTotal + (effectiveLineTotal - marketLineTotal));
      if (picked.isReserved) hasReserved = true;
      if (picked.isOld) hasOld = true;

      items.push({
        card: picked.card,
        place: slot.place,
        qty: slot.qty,
        placeMultiplier: placeMult,
        totalQty,
        marketUnit: picked.marketPrice,
        effectiveUnit: picked.effectiveCost,
        marketLineTotal,
        effectiveLineTotal,
        surchargePct: picked.surchargePct,
        isReserved: picked.isReserved,
        isOld: picked.isOld,
        hasSurcharge: picked.hasSurcharge,
        metaPct: picked.metaPct ?? null,
      });
    }

    return {
      id: tpl.id,
      category: tpl.category,
      isCedh: tpl.isCedh,
      name: tpl.name,
      subtitle: tpl.subtitle,
      items,
      totalMarket,
      totalEffectiveCost,
      surchargeTotal,
      remainingBudget: round2(Math.max(0, targetBudget - totalEffectiveCost)),
      storeNetProfit: round2(rev - totalEffectiveCost - extra - matTotal),
      hasReserved,
      hasOld,
    };
  });

  return {
    format: formatMeta.id,
    matchMode: formatMeta.matchMode,
    targetBudget,
    budgetPct: pct,
    includeReserved: allowRl,
    revenue: rev,
    entryFee: round2(Math.max(0, toNum(entryFee) ?? 0)),
    lists,
  };
}

export function buildCommanderExampleLists(opts = {}) {
  return buildFormatExampleLists({ format: 'commander', ...opts });
}

export function calcTournament(input = {}) {
  const formatMeta = getFormatMeta(input.format);
  const players = Math.max(0, Math.floor(toNum(input.players) ?? 0));
  const basePlayers =
    toNum(input.basePlayers) !== null ? Math.max(0, Math.floor(toNum(input.basePlayers))) : players;
  const currency = input.currency === 'usd' ? 'usd' : 'eur';
  const profitMode = normalizeProfitMode(input.profitMode);
  const targetProfit = toNum(input.targetProfit) ?? 0;
  const targetProfitPct = toNum(input.targetProfitPct) ?? 0;
  const fixedEntryFee = toNum(input.fixedEntryFee) ?? 0;
  const extraCosts = toNum(input.extraCosts) ?? 0;
  const roundingStep = toNum(input.roundingStep) ?? 0;
  const prizeBudget = toNum(input.prizeBudget) ?? 0;
  const rawPrizes = Array.isArray(input.prizes) ? input.prizes : [];

  const limitedUnitsPerPlayer = formatMeta.isLimited
    ? toNum(input.limitedUnitsPerPlayer) ?? formatMeta.limitedDefaults.unitsPerPlayer
    : 0;
  const limitedUnitCost = formatMeta.isLimited
    ? toNum(input.limitedUnitCost) ?? formatMeta.limitedDefaults.unitCost
    : 0;
  const limitedExtraPerPlayer = formatMeta.isLimited
    ? toNum(input.limitedExtraPerPlayer) ?? 0
    : 0;
  const limitedMaterialPerPlayer = formatMeta.isLimited
    ? round2(limitedUnitsPerPlayer * limitedUnitCost + limitedExtraPerPlayer)
    : 0;
  const baseLimitedMaterialTotal = round2(limitedMaterialPerPlayer * basePlayers);
  const limitedMaterialTotal = round2(limitedMaterialPerPlayer * players);

  let prizeTotal = 0;
  let prizeMarketTotal = 0;
  let totalItems = 0;
  let missingPrices = 0;

  const costMix = {
    cards: { cost: 0, market: 0, items: 0 },
    vouchers: { cost: 0, market: 0, items: 0 },
    sealed: { cost: 0, market: 0, items: 0 },
    raffleStock: { cost: 0, market: 0, items: 0 },
    other: { cost: 0, market: 0, items: 0 },
  };

  const classifyCategory = (item) => {
    if (item?.kind === 'voucher') return 'vouchers';
    if (
      item?.kind === 'raffle' ||
      item?.isDeadStock === true ||
      parsePlace(item?.place, Math.max(players, 1)).kind === 'raffle'
    ) {
      return 'raffleStock';
    }
    if (item?.kind === 'sealed') return 'sealed';
    if (item?.kind === 'card') return 'cards';
    return 'other';
  };

  const prizeItems = rawPrizes.map((prize) => {
    const qty = Math.max(1, Math.floor(toNum(prize?.qty) ?? 1));
    const placeMultiplier = getPlaceMultiplier(prize?.place, players);
    const totalQty = qty * placeMultiplier;
    const minPlayers = Math.max(0, Math.floor(toNum(prize?.minPlayers) ?? 0));
    const active = minPlayers <= 0 || players >= minPlayers;
    const { unitPrice, priceSource, priceKey, marketPrice } = calcPrizeUnitPrice(prize, currency);
    const lineTotal = round2(unitPrice * totalQty);
    const marketUnit = marketPrice;
    const marketLineTotal = round2(marketUnit * totalQty);
    const marginInfo = calcPrizeMarginContribution(lineTotal, prize?.marginPct);
    const category = classifyCategory(prize);
    if (active) {
      prizeTotal += lineTotal;
      prizeMarketTotal += marketLineTotal;
      totalItems += totalQty;
      costMix[category].cost += lineTotal;
      costMix[category].market += marketLineTotal;
      costMix[category].items += totalQty;
      if (priceSource === 'missing') missingPrices += 1;
    }
    return {
      ...prize,
      minPlayers,
      active,
      qty,
      placeMultiplier,
      totalQty,
      unitPrice,
      lineTotal,
      priceSource,
      priceKey,
      marketUnit,
      marketLineTotal,
      marginPct: marginInfo.safeMarginPct,
      marginClamped: marginInfo.marginClamped,
      prizeContribution: marginInfo.contribution,
      category,
    };
  });

  const activePrizeItems = prizeItems.filter((item) => item.active);
  const nonVoucherMarketTotal = round2(
    activePrizeItems
      .filter((item) => item.kind !== 'voucher')
      .reduce((s, item) => s + item.marketLineTotal, 0)
  );
  const basePrizeItems = prizeItems.filter((item) => item.minPlayers <= 0);
  const costAtBaseOf = (item) =>
    round2(item.unitPrice * item.qty * getPlaceMultiplier(item.place, basePlayers));
  const basePrizeTotal = round2(basePrizeItems.reduce((s, item) => s + costAtBaseOf(item), 0));
  const baseTotalCost = round2(basePrizeTotal + extraCosts + baseLimitedMaterialTotal);

  const extraTierTargets = Array.isArray(input.tierTargets)
    ? input.tierTargets.map((n) => Math.floor(toNum(n) ?? 0)).filter((n) => n > 0)
    : [];
  const tierCutoffs = [
    ...new Set([...prizeItems.map((i) => i.minPlayers), ...extraTierTargets].filter((n) => n > 0)),
  ].sort((a, b) => a - b);

  for (const key of Object.keys(costMix)) {
    costMix[key].cost = round2(costMix[key].cost);
    costMix[key].market = round2(costMix[key].market);
  }

  prizeTotal = round2(prizeTotal);
  prizeMarketTotal = round2(prizeMarketTotal);
  const acquisitionSavings = round2(prizeMarketTotal - prizeTotal);
  const totalCost = round2(prizeTotal + extraCosts + limitedMaterialTotal);

  let requiredRevenue = totalCost;
  let rawEntryFee = 0;
  let entryFee = 0;

  if (toNum(input.lockedEntryFee) !== null) {
    entryFee = round2(toNum(input.lockedEntryFee));
    rawEntryFee =
      toNum(input.lockedRawEntryFee) !== null ? round2(toNum(input.lockedRawEntryFee)) : entryFee;
    requiredRevenue = round2(entryFee * players);
  } else if (profitMode === 'entry') {
    entryFee = round2(fixedEntryFee);
    rawEntryFee = entryFee;
    requiredRevenue = round2(entryFee * players);
  } else if (profitMode === 'fixed-prizes') {
    const baseRequired = round2(
      basePrizeItems.reduce(
        (s, item) => s + costAtBaseOf(item) / (1 - item.marginPct / 100),
        0
      ) + extraCosts + baseLimitedMaterialTotal
    );
    requiredRevenue = round2(
      activePrizeItems.reduce(
        (s, item) => s + item.lineTotal / (1 - item.marginPct / 100),
        0
      ) + extraCosts + limitedMaterialTotal
    );
    rawEntryFee = basePlayers > 0 ? round2(baseRequired / basePlayers) : 0;
    entryFee = basePlayers > 0 ? roundUpToStep(baseRequired / basePlayers, roundingStep) : 0;
  } else {
    const baseRequired =
      profitMode === 'percent'
        ? round2(baseTotalCost * (1 + targetProfitPct / 100))
        : round2(baseTotalCost + targetProfit);
    requiredRevenue =
      profitMode === 'percent'
        ? round2(totalCost * (1 + targetProfitPct / 100))
        : round2(totalCost + targetProfit);
    rawEntryFee = basePlayers > 0 ? round2(baseRequired / basePlayers) : 0;
    entryFee = basePlayers > 0 ? roundUpToStep(baseRequired / basePlayers, roundingStep) : 0;
  }

  const tierScenarios = [];
  if (!input._skipTiers && tierCutoffs.length > 0) {
    let prevPlayers = basePlayers;
    for (const n of tierCutoffs) {
      const added = prizeItems.filter((i) => i.minPlayers === n);
      const itemQtyAtN = (i) => i.qty * getPlaceMultiplier(i.place, n);
      const itemCostAtN = (i) => round2(i.unitPrice * itemQtyAtN(i));
      const itemMarketAtN = (i) => round2(i.marketUnit * itemQtyAtN(i));
      const addedItems = added.reduce((s, i) => s + itemQtyAtN(i), 0);
      const addedCost = round2(added.reduce((s, i) => s + itemCostAtN(i), 0));
      const addedMarket = round2(added.reduce((s, i) => s + itemMarketAtN(i), 0));
      const activeAtN = prizeItems.filter((i) => i.minPlayers <= n);
      const tierPrizeCost = round2(activeAtN.reduce((s, i) => s + itemCostAtN(i), 0));
      const tierPrizeMarket = round2(activeAtN.reduce((s, i) => s + itemMarketAtN(i), 0));
      const tierLimitedCost = round2(limitedMaterialPerPlayer * n);
      const tierTotalCost = round2(tierPrizeCost + extraCosts + tierLimitedCost);
      const deltaPlayers = Math.max(0, n - prevPlayers);
      const addedLimitedCost = round2(limitedMaterialPerPlayer * deltaPlayers);
      const incrementalRevenue = round2(deltaPlayers * entryFee);
      const incrementalBalance = round2(incrementalRevenue - addedCost - addedLimitedCost);
      const totalRevenue = round2(n * entryFee);
      const netProfit = round2(totalRevenue - tierTotalCost);
      const coveredByIncrement =
        n > prevPlayers
          ? addedCost + addedLimitedCost <= incrementalRevenue + 1e-9
          : addedCost + addedLimitedCost <= 1e-9;
      const coversTotalCost = netProfit >= -1e-9;
      const isCovered = coversTotalCost && coveredByIncrement;

      tierScenarios.push({
        minPlayers: n,
        prevPlayers,
        deltaPlayers,
        incrementalRevenue,
        incrementalBalance,
        addedItems,
        addedCost,
        addedMarket,
        prizeCost: tierPrizeCost,
        prizeMarket: tierPrizeMarket,
        totalCost: tierTotalCost,
        totalRevenue,
        netProfit,
        entryFee,
        coveredByIncrement,
        coversTotalCost,
        isCovered,
      });
      prevPlayers = Math.max(prevPlayers, n);
    }
  }

  const actualRevenue = round2(entryFee * players);
  const actualProfit = round2(actualRevenue - totalCost);
  const profitMarginPct = totalCost > 0 ? round2((actualProfit / totalCost) * 100) : 0;
  const revenueSharePct = actualRevenue > 0 ? round2((prizeTotal / actualRevenue) * 100) : 0;
  const playerReturnPct = actualRevenue > 0 ? round2((prizeMarketTotal / actualRevenue) * 100) : 0;
  const profitPerPlayer = players > 0 ? round2(actualProfit / players) : 0;
  let breakEvenPlayers;
  if (limitedMaterialPerPlayer > 0) {
    const nonMaterialCost = round2(prizeTotal + extraCosts);
    const netPerPlayer = round2(entryFee - limitedMaterialPerPlayer);
    if (nonMaterialCost <= 0 && netPerPlayer >= -1e-9) {
      breakEvenPlayers = 0;
    } else if (netPerPlayer <= 1e-9) {
      breakEvenPlayers = null;
    } else {
      breakEvenPlayers = Math.ceil(nonMaterialCost / netPerPlayer - 1e-9);
    }
  } else {
    breakEvenPlayers =
      totalCost <= 0 ? 0 : entryFee > 0 ? Math.ceil(totalCost / entryFee - 1e-9) : null;
  }
  const budgetUsedPct = prizeBudget > 0 ? round2((prizeTotal / prizeBudget) * 100) : null;
  const payouts = calcPayouts(activePrizeItems, players, entryFee);
  const deadStockLiquidatedCost = costMix.raffleStock.cost;
  const deadStockLiquidatedMarket = costMix.raffleStock.market;
  const voucherReinvestedMarket = costMix.vouchers.market;
  const prizeLeverageRatio = prizeTotal > 0 ? round2(prizeMarketTotal / prizeTotal) : 1;
  const feelGoodPct = payouts.feelGoodPct;
  const estimatedWinners = payouts.estimatedWinners;

  const profitAdvice = calcProfitTargetAdvice({
    profitMode,
    targetProfit,
    targetProfitPct,
    totalCost,
    extraCosts,
    prizeMarketTotal,
    actualRevenue,
    playerReturnPct,
    currency,
  });

  return {
    format: formatMeta.id,
    matchMode: formatMeta.matchMode,
    isLimited: formatMeta.isLimited,
    limitedUnitsPerPlayer,
    limitedUnitCost,
    limitedExtraPerPlayer,
    limitedMaterialPerPlayer,
    limitedMaterialTotal,
    baseLimitedMaterialTotal,
    players,
    basePlayers,
    basePrizeTotal,
    baseTotalCost,
    currency,
    profitMode,
    extraCosts,
    roundingStep,
    prizeBudget,
    budgetUsedPct,
    prizeTotal,
    prizeMarketTotal,
    nonVoucherMarketTotal,
    acquisitionSavings,
    totalItems,
    missingPrices,
    totalCost,
    requiredRevenue,
    rawEntryFee,
    entryFee,
    actualRevenue,
    actualProfit,
    profitMarginPct,
    revenueSharePct,
    playerReturnPct,
    profitPerPlayer,
    breakEvenPlayers,
    costMix,
    deadStockLiquidatedCost,
    deadStockLiquidatedMarket,
    voucherReinvestedMarket,
    prizeLeverageRatio,
    feelGoodPct,
    estimatedWinners,
    payouts,
    tierCutoffs,
    tierScenarios,
    profitAdvice,
    prizeItems,
  };
}

export function buildTournamentRecord(payload = {}) {
  const rawConfig =
    payload?.config && typeof payload.config === 'object' ? payload.config : payload || {};

  const rawFormat = String(payload?.format ?? rawConfig.format ?? '')
    .trim()
    .toLowerCase();
  const format = ALLOWED_FORMATS.includes(rawFormat) ? rawFormat : 'commander';

  const rawEventType = String(payload?.eventType ?? '')
    .trim()
    .toLowerCase();
  const eventType = ALLOWED_EVENT_TYPES.includes(rawEventType) ? rawEventType : 'weekly';

  const rawName = String(payload?.name ?? '').trim();
  const name = (rawName || `Torneo ${format.toUpperCase()}`).slice(0, 120);

  const rawDate = String(payload?.playedAt ?? '').trim();
  const playedAt = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    ? rawDate
    : new Date().toISOString().slice(0, 10);

  const plannedPlayers = Math.max(
    0,
    Math.floor(toNum(payload?.plannedPlayers) ?? toNum(rawConfig.players) ?? 0)
  );
  const actualPlayers = Math.max(
    0,
    Math.floor(toNum(payload?.actualPlayers) ?? toNum(rawConfig.players) ?? plannedPlayers)
  );

  const rawTags = Array.isArray(payload?.tags)
    ? payload.tags
    : typeof payload?.tags === 'string'
      ? payload.tags.split(',')
      : [];
  const tags = [];
  const seenTags = new Set();
  for (const tag of rawTags) {
    const cleaned = String(tag ?? '')
      .trim()
      .slice(0, 30);
    if (cleaned && !seenTags.has(cleaned)) {
      seenTags.add(cleaned);
      tags.push(cleaned);
      if (tags.length >= 10) break;
    }
  }

  const notes = String(payload?.notes ?? '')
    .trim()
    .slice(0, 500);

  const currency = (rawConfig.currency ?? payload?.currency) === 'usd' ? 'usd' : 'eur';
  const profitMode = normalizeProfitMode(rawConfig.profitMode);
  const prizes = Array.isArray(rawConfig.prizes)
    ? rawConfig.prizes.map((p) => (p && typeof p === 'object' ? { ...p } : {}))
    : [];

  const config = {
    players: actualPlayers,
    currency,
    profitMode,
    targetProfit: toNum(rawConfig.targetProfit) ?? 0,
    targetProfitPct: toNum(rawConfig.targetProfitPct) ?? 0,
    fixedEntryFee: toNum(rawConfig.fixedEntryFee) ?? 0,
    extraCosts: toNum(rawConfig.extraCosts) ?? 0,
    prizeBudget: toNum(rawConfig.prizeBudget) ?? 0,
    roundingStep: toNum(rawConfig.roundingStep) ?? 0,
    format,
    ...(getFormatMeta(format).isLimited
      ? {
          limitedUnitsPerPlayer:
            toNum(rawConfig.limitedUnitsPerPlayer) ??
            getFormatMeta(format).limitedDefaults.unitsPerPlayer,
          limitedUnitCost:
            toNum(rawConfig.limitedUnitCost) ?? getFormatMeta(format).limitedDefaults.unitCost,
          limitedExtraPerPlayer: toNum(rawConfig.limitedExtraPerPlayer) ?? 0,
        }
      : {}),
    prizes,
  };

  const res = calcTournament(config);
  const metrics = {
    entryFee: res.entryFee,
    actualRevenue: res.actualRevenue,
    prizeCost: res.prizeTotal,
    prizeMarket: res.prizeMarketTotal,
    extraCosts: res.extraCosts,
    limitedMaterialCost: res.limitedMaterialTotal,
    limitedMaterialPerPlayer: res.limitedMaterialPerPlayer,
    totalCost: res.totalCost,
    netProfit: res.actualProfit,
    profitMarginPct: res.profitMarginPct,
    profitPerPlayer: res.profitPerPlayer,
    playerReturnPct: res.playerReturnPct,
    revenueSharePct: res.revenueSharePct,
    prizeLeverageRatio: res.prizeLeverageRatio,
    acquisitionSavings: res.acquisitionSavings,
    deadStockLiquidatedCost: res.deadStockLiquidatedCost,
    deadStockLiquidatedMarket: res.deadStockLiquidatedMarket,
    voucherReinvestedMarket: res.voucherReinvestedMarket,
    breakEvenPlayers: res.breakEvenPlayers,
    feelGoodPct: res.feelGoodPct,
    estimatedWinners: res.estimatedWinners,
    raffleUnits: res.payouts.raffleUnits,
    costMix: res.costMix,
  };

  return {
    name,
    playedAt,
    format,
    eventType,
    plannedPlayers,
    actualPlayers,
    tags,
    notes,
    currency: res.currency,
    config,
    metrics,
  };
}

export function calcTemporalInsights(records = [], currency = 'eur') {
  const targetCurrency = currency === 'usd' ? 'usd' : 'eur';
  const list = Array.isArray(records) ? records : [];

  let excludedOtherCurrency = 0;
  const matching = [];
  for (const rec of list) {
    if (!rec || typeof rec !== 'object') continue;
    const recCurrency = (rec.currency ?? rec.config?.currency ?? 'eur') === 'usd' ? 'usd' : 'eur';
    if (recCurrency !== targetCurrency) {
      excludedOtherCurrency += 1;
      continue;
    }
    matching.push(rec);
  }

  matching.sort((a, b) => {
    const dateA = String(a.playedAt ?? '');
    const dateB = String(b.playedAt ?? '');
    if (dateA !== dateB) return dateA.localeCompare(dateB);
    return String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''));
  });

  const prizeMix = {
    cards: { cost: 0, market: 0 },
    vouchers: { cost: 0, market: 0 },
    sealed: { cost: 0, market: 0 },
    raffleStock: { cost: 0, market: 0 },
    other: { cost: 0, market: 0 },
  };

  const timeline = [];
  const monthMap = new Map();
  const formatMap = new Map();

  let totalPlayers = 0;
  let totalRevenue = 0;
  let totalCost = 0;
  let totalNetProfit = 0;
  let totalPrizeCost = 0;
  let totalPrizeMarket = 0;
  let totalSavings = 0;
  let totalDeadStockLiquidatedCost = 0;
  let totalDeadStockLiquidatedMarket = 0;
  let totalVoucherReinvestedMarket = 0;
  let sumPlayerReturnPct = 0;
  let sumFeelGoodPct = 0;
  let underBreakEvenCount = 0;
  let sumAttendanceDelta = 0;

  for (const rec of matching) {
    const metrics = rec.metrics || calcTournament(rec.config || rec);
    const players = Math.max(0, Math.floor(toNum(rec.actualPlayers) ?? toNum(rec.config?.players) ?? 0));
    const plannedPlayers = Math.max(
      0,
      Math.floor(toNum(rec.plannedPlayers) ?? toNum(rec.config?.players) ?? players)
    );
    const attendanceDelta = players - plannedPlayers;
    const playedAt = String(rec.playedAt ?? '');
    const month = playedAt.slice(0, 7);
    const format = String(rec.format ?? rec.config?.format ?? 'other').toLowerCase();
    const eventType = String(rec.eventType ?? 'weekly').toLowerCase();

    const revenue = Number.isFinite(metrics.actualRevenue) ? metrics.actualRevenue : 0;
    const cost = Number.isFinite(metrics.totalCost) ? metrics.totalCost : 0;
    const netProfit = Number.isFinite(metrics.netProfit)
      ? metrics.netProfit
      : Number.isFinite(metrics.actualProfit)
        ? metrics.actualProfit
        : round2(revenue - cost);
    const prizeCost = Number.isFinite(metrics.prizeCost)
      ? metrics.prizeCost
      : Number.isFinite(metrics.prizeTotal)
        ? metrics.prizeTotal
        : 0;
    const prizeMarket = Number.isFinite(metrics.prizeMarket)
      ? metrics.prizeMarket
      : Number.isFinite(metrics.prizeMarketTotal)
        ? metrics.prizeMarketTotal
        : 0;
    const savings = Number.isFinite(metrics.acquisitionSavings)
      ? metrics.acquisitionSavings
      : round2(prizeMarket - prizeCost);
    const deadStockCost = Number.isFinite(metrics.deadStockLiquidatedCost)
      ? metrics.deadStockLiquidatedCost
      : 0;
    const deadStockMarket = Number.isFinite(metrics.deadStockLiquidatedMarket)
      ? metrics.deadStockLiquidatedMarket
      : 0;
    const voucherMarket = Number.isFinite(metrics.voucherReinvestedMarket)
      ? metrics.voucherReinvestedMarket
      : 0;
    const playerReturnPct = Number.isFinite(metrics.playerReturnPct) ? metrics.playerReturnPct : 0;
    const feelGoodPct = Number.isFinite(metrics.feelGoodPct) ? metrics.feelGoodPct : 0;
    const breakEvenPlayers =
      metrics.breakEvenPlayers === null || metrics.breakEvenPlayers === undefined
        ? null
        : metrics.breakEvenPlayers;

    totalPlayers += players;
    totalRevenue += revenue;
    totalCost += cost;
    totalNetProfit += netProfit;
    totalPrizeCost += prizeCost;
    totalPrizeMarket += prizeMarket;
    totalSavings += savings;
    totalDeadStockLiquidatedCost += deadStockCost;
    totalDeadStockLiquidatedMarket += deadStockMarket;
    totalVoucherReinvestedMarket += voucherMarket;
    sumPlayerReturnPct += playerReturnPct;
    sumFeelGoodPct += feelGoodPct;
    sumAttendanceDelta += attendanceDelta;
    if (netProfit < 0 || (breakEvenPlayers !== null && players < breakEvenPlayers)) {
      underBreakEvenCount += 1;
    }

    if (metrics.costMix && typeof metrics.costMix === 'object') {
      for (const key of Object.keys(prizeMix)) {
        const entry = metrics.costMix[key];
        if (entry) {
          prizeMix[key].cost += Number.isFinite(entry.cost) ? entry.cost : 0;
          prizeMix[key].market += Number.isFinite(entry.market) ? entry.market : 0;
        }
      }
    }

    timeline.push({
      id: rec.id ?? rec._id ?? null,
      name: rec.name ?? '',
      playedAt,
      month,
      format,
      eventType,
      players,
      plannedPlayers,
      attendanceDelta,
      revenue: round2(revenue),
      totalCost: round2(cost),
      netProfit: round2(netProfit),
      playerReturnPct: round2(playerReturnPct),
      feelGoodPct: round2(feelGoodPct),
      savings: round2(savings),
    });

    if (!monthMap.has(month)) {
      monthMap.set(month, {
        month,
        tournaments: 0,
        players: 0,
        revenue: 0,
        totalCost: 0,
        netProfit: 0,
        savings: 0,
        deadStockCost: 0,
      });
    }
    const mEntry = monthMap.get(month);
    mEntry.tournaments += 1;
    mEntry.players += players;
    mEntry.revenue += revenue;
    mEntry.totalCost += cost;
    mEntry.netProfit += netProfit;
    mEntry.savings += savings;
    mEntry.deadStockCost += deadStockCost;

    if (!formatMap.has(format)) {
      formatMap.set(format, {
        format,
        tournaments: 0,
        totalPlayers: 0,
        totalRevenue: 0,
        totalNetProfit: 0,
        sumRtpPct: 0,
        sumFeelGoodPct: 0,
        sumAttendanceDelta: 0,
      });
    }
    const fEntry = formatMap.get(format);
    fEntry.tournaments += 1;
    fEntry.totalPlayers += players;
    fEntry.totalRevenue += revenue;
    fEntry.totalNetProfit += netProfit;
    fEntry.sumRtpPct += playerReturnPct;
    fEntry.sumFeelGoodPct += feelGoodPct;
    fEntry.sumAttendanceDelta += attendanceDelta;
  }

  for (const key of Object.keys(prizeMix)) {
    prizeMix[key].cost = round2(prizeMix[key].cost);
    prizeMix[key].market = round2(prizeMix[key].market);
  }

  const tournamentCount = matching.length;
  totalRevenue = round2(totalRevenue);
  totalCost = round2(totalCost);
  totalNetProfit = round2(totalNetProfit);
  totalPrizeCost = round2(totalPrizeCost);
  totalPrizeMarket = round2(totalPrizeMarket);
  totalSavings = round2(totalSavings);
  totalDeadStockLiquidatedCost = round2(totalDeadStockLiquidatedCost);
  totalDeadStockLiquidatedMarket = round2(totalDeadStockLiquidatedMarket);
  totalVoucherReinvestedMarket = round2(totalVoucherReinvestedMarket);

  const totals = {
    tournamentCount,
    totalPlayers,
    avgPlayers: tournamentCount > 0 ? round2(totalPlayers / tournamentCount) : 0,
    totalRevenue,
    totalCost,
    totalNetProfit,
    avgProfitPerTournament: tournamentCount > 0 ? round2(totalNetProfit / tournamentCount) : 0,
    avgProfitPerPlayer: totalPlayers > 0 ? round2(totalNetProfit / totalPlayers) : 0,
    totalPrizeCost,
    totalPrizeMarket,
    totalSavings,
    overallLeverageRatio: totalPrizeCost > 0 ? round2(totalPrizeMarket / totalPrizeCost) : 1,
    totalDeadStockLiquidatedCost,
    totalDeadStockLiquidatedMarket,
    totalVoucherReinvestedMarket,
    avgPlayerReturnPct: tournamentCount > 0 ? round2(sumPlayerReturnPct / tournamentCount) : 0,
    avgFeelGoodPct: tournamentCount > 0 ? round2(sumFeelGoodPct / tournamentCount) : 0,
    underBreakEvenCount,
    avgAttendanceDelta: tournamentCount > 0 ? round2(sumAttendanceDelta / tournamentCount) : 0,
  };

  const byMonth = Array.from(monthMap.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((m) => ({
      month: m.month,
      tournaments: m.tournaments,
      players: m.players,
      revenue: round2(m.revenue),
      totalCost: round2(m.totalCost),
      netProfit: round2(m.netProfit),
      savings: round2(m.savings),
      deadStockCost: round2(m.deadStockCost),
    }));

  const byFormat = Array.from(formatMap.values())
    .map((f) => ({
      format: f.format,
      tournaments: f.tournaments,
      totalPlayers: f.totalPlayers,
      avgPlayers: round2(f.totalPlayers / f.tournaments),
      totalRevenue: round2(f.totalRevenue),
      totalNetProfit: round2(f.totalNetProfit),
      avgNetProfit: round2(f.totalNetProfit / f.tournaments),
      profitPerPlayer: f.totalPlayers > 0 ? round2(f.totalNetProfit / f.totalPlayers) : 0,
      avgRtpPct: round2(f.sumRtpPct / f.tournaments),
      avgFeelGoodPct: round2(f.sumFeelGoodPct / f.tournaments),
      avgAttendanceDelta: round2(f.sumAttendanceDelta / f.tournaments),
    }))
    .sort((a, b) => b.totalNetProfit - a.totalNetProfit);

  const recommendations = [];
  if (tournamentCount > 0) {
    const bestByPlayer = [...byFormat].sort((a, b) => b.profitPerPlayer - a.profitPerPlayer)[0];
    if (bestByPlayer) {
      recommendations.push(
        `El formato más rentable por jugador es ${bestByPlayer.format.toUpperCase()} (${formatMoney(bestByPlayer.profitPerPlayer, targetCurrency)}/jugador en ${bestByPlayer.tournaments} torneo(s)).`
      );
    }

    const losingFormats = byFormat.filter((f) => f.totalNetProfit < 0);
    if (losingFormats.length > 0) {
      const names = losingFormats.map((f) => f.format.toUpperCase()).join(', ');
      recommendations.push(
        `Alerta de rentabilidad: ${names} acumula(n) beneficio neto negativo; revisa la inscripción o sustituye premios de alto coste por vales de tienda.`
      );
    }

    if (underBreakEvenCount > 0) {
      recommendations.push(
        `${underBreakEvenCount} de ${tournamentCount} torneo(s) quedaron por debajo del punto de equilibrio; ajusta el mínimo de jugadores o los costes fijos.`
      );
    }

    if (totals.avgAttendanceDelta < -1) {
      recommendations.push(
        `La asistencia real está ${Math.abs(totals.avgAttendanceDelta)} jugadores por debajo de lo previsto de media; escala los premios fijos a la asistencia real.`
      );
    }

    if (totals.avgFeelGoodPct < 35) {
      recommendations.push(
        `Solo un ${totals.avgFeelGoodPct}% de jugadores se lleva premio de media; añade sorteos de stock parado o promos de participación para mejorar la retención.`
      );
    }

    if (totalVoucherReinvestedMarket > 0 || totalDeadStockLiquidatedMarket > 0) {
      recommendations.push(
        `Los vales (${formatMoney(totalVoucherReinvestedMarket, targetCurrency)} PVP) y sorteos de stock parado (${formatMoney(totalDeadStockLiquidatedMarket, targetCurrency)} PVP) elevan el apalancamiento a ${totals.overallLeverageRatio}x.`
      );
    } else {
      recommendations.push(
        `No estás usando vales de tienda ni sorteos de stock parado; incorporarlos aumenta el valor percibido de los premios sin erosionar el margen.`
      );
    }
  }

  return {
    currency: targetCurrency,
    excludedOtherCurrency,
    totals,
    timeline,
    byMonth,
    byFormat,
    prizeMix,
    recommendations: recommendations.slice(0, 5),
  };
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
