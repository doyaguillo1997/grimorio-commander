import {
  toNum,
  round2,
  ALLOWED_FORMATS,
  getFormatMeta,
  ALLOWED_EVENT_TYPES,
  calcPrizeUnitPrice,
  roundUpToStep,
  parsePlace,
  calcPrizeMarginContribution,
  normalizeProfitMode,
  getPlaceMultiplier,
  formatMoney,
  resolveActiveTierCutoff,
} from "./primitives.mjs";
import {
  calcPayouts,
  calcProfitTargetAdvice,
} from "./distributions.mjs";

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

  const activeTierCutoff = resolveActiveTierCutoff(rawPrizes, players);

  const prizeItems = rawPrizes.map((prize) => {
    const qty = Math.max(1, Math.floor(toNum(prize?.qty) ?? 1));
    const placeMultiplier = getPlaceMultiplier(prize?.place, players);
    const totalQty = qty * placeMultiplier;
    const minPlayers = Math.max(0, Math.floor(toNum(prize?.minPlayers) ?? 0));
    const active = minPlayers === activeTierCutoff;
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
    let prevTierTotalCost = baseTotalCost;
    for (const n of tierCutoffs) {
      const added = prizeItems.filter((i) => i.minPlayers === n);
      const itemQtyAtN = (i) => i.qty * getPlaceMultiplier(i.place, n);
      const itemCostAtN = (i) => round2(i.unitPrice * itemQtyAtN(i));
      const itemMarketAtN = (i) => round2(i.marketUnit * itemQtyAtN(i));
      const addedItems = added.reduce((s, i) => s + itemQtyAtN(i), 0);
      const addedCost = round2(added.reduce((s, i) => s + itemCostAtN(i), 0));
      const addedMarket = round2(added.reduce((s, i) => s + itemMarketAtN(i), 0));
      const effectiveCutoffAtN = resolveActiveTierCutoff(prizeItems, n);
      const activeAtN = prizeItems.filter((i) => i.minPlayers === effectiveCutoffAtN);
      const tierPrizeCost = round2(activeAtN.reduce((s, i) => s + itemCostAtN(i), 0));
      const tierPrizeMarket = round2(activeAtN.reduce((s, i) => s + itemMarketAtN(i), 0));
      const tierLimitedCost = round2(limitedMaterialPerPlayer * n);
      const tierTotalCost = round2(tierPrizeCost + extraCosts + tierLimitedCost);
      const deltaPlayers = Math.max(0, n - prevPlayers);
      const deltaTotalCost = round2(tierTotalCost - prevTierTotalCost);
      const incrementalRevenue = round2(deltaPlayers * entryFee);
      const incrementalBalance = round2(incrementalRevenue - deltaTotalCost);
      const totalRevenue = round2(n * entryFee);
      const netProfit = round2(totalRevenue - tierTotalCost);
      const coveredByIncrement =
        n > prevPlayers
          ? deltaTotalCost <= incrementalRevenue + 1e-9
          : deltaTotalCost <= 1e-9;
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
      prevTierTotalCost = tierTotalCost;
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
    activeTierCutoff,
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
    ...(Array.isArray(rawConfig.tierTargets) && rawConfig.tierTargets.length > 0
      ? {
          tierTargets: [
            ...new Set(
              rawConfig.tierTargets
                .map((n) => Math.floor(toNum(n) ?? 0))
                .filter((n) => n > 0)
            ),
          ].sort((a, b) => a - b),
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
    hasTiers: res.tierCutoffs.length > 0,
    tierCutoffs: res.tierCutoffs,
    activeTierCutoff: res.activeTierCutoff,
    reachedTier: res.activeTierCutoff > 0,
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
  let withTiersCount = 0;
  let withoutTiersCount = 0;
  let reachedTierCount = 0;
  let playersWithTiers = 0;
  let playersWithoutTiers = 0;
  let deltaWithTiers = 0;
  let deltaWithoutTiers = 0;

  for (const rec of matching) {
    const metrics = rec.metrics || calcTournament(rec.config || rec);
    const players = Math.max(0, Math.floor(toNum(rec.actualPlayers) ?? toNum(rec.config?.players) ?? 0));
    const plannedPlayers = Math.max(
      0,
      Math.floor(toNum(rec.plannedPlayers) ?? toNum(rec.config?.players) ?? players)
    );
    const attendanceDelta = players - plannedPlayers;
    const recPrizes = Array.isArray(rec.config?.prizes) ? rec.config.prizes : [];
    const recTierCutoffs = Array.isArray(metrics.tierCutoffs)
      ? metrics.tierCutoffs
      : [
          ...new Set(
            [
              ...recPrizes.map((p) => Math.max(0, Math.floor(toNum(p?.minPlayers) ?? 0))),
              ...(Array.isArray(rec.config?.tierTargets)
                ? rec.config.tierTargets.map((n) => Math.floor(toNum(n) ?? 0))
                : []),
            ].filter((n) => n > 0)
          ),
        ].sort((a, b) => a - b);
    const hasTiers = typeof metrics.hasTiers === 'boolean' ? metrics.hasTiers : recTierCutoffs.length > 0;
    const activeTierCutoff = Number.isFinite(metrics.activeTierCutoff)
      ? metrics.activeTierCutoff
      : resolveActiveTierCutoff(recPrizes, players);
    const reachedTier = hasTiers && activeTierCutoff > 0;
    if (hasTiers) {
      withTiersCount += 1;
      playersWithTiers += players;
      deltaWithTiers += attendanceDelta;
      if (reachedTier) reachedTierCount += 1;
    } else {
      withoutTiersCount += 1;
      playersWithoutTiers += players;
      deltaWithoutTiers += attendanceDelta;
    }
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
      hasTiers,
      tierCutoffs: recTierCutoffs,
      activeTierCutoff,
      reachedTier,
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

  const avgPlayersWithTiers = withTiersCount > 0 ? round2(playersWithTiers / withTiersCount) : 0;
  const avgPlayersWithoutTiers =
    withoutTiersCount > 0 ? round2(playersWithoutTiers / withoutTiersCount) : 0;
  const tierImpact = {
    withTiersCount,
    withoutTiersCount,
    reachedTierCount,
    avgPlayersWithTiers,
    avgPlayersWithoutTiers,
    liftPlayers:
      withTiersCount > 0 && withoutTiersCount > 0
        ? round2(avgPlayersWithTiers - avgPlayersWithoutTiers)
        : null,
    avgDeltaWithTiers: withTiersCount > 0 ? round2(deltaWithTiers / withTiersCount) : 0,
    avgDeltaWithoutTiers: withoutTiersCount > 0 ? round2(deltaWithoutTiers / withoutTiersCount) : 0,
  };

  const recommendations = [];
  if (tournamentCount > 0) {
    if (withTiersCount > 0) {
      if (tierImpact.liftPlayers !== null) {
        const sign = tierImpact.liftPlayers > 0 ? '+' : '';
        recommendations.push(
          `Tramos de premios: ${withTiersCount} torneo(s) con tramos promedian ${avgPlayersWithTiers} jug. (${sign}${tierImpact.liftPlayers} vs sin tramos) y ${reachedTierCount}/${withTiersCount} alcanzaron un tramo.`
        );
      } else {
        recommendations.push(
          `Tramos de premios: ${reachedTierCount} de ${withTiersCount} torneo(s) con tramos alcanzaron un tramo superior (media: ${avgPlayersWithTiers} jug.).`
        );
      }
    }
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
    tierImpact,
    recommendations: recommendations.slice(0, 5),
  };
}
