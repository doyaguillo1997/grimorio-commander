import {
  toNum,
  round2,
  calcMatchStructure,
  calcPrizeUnitPrice,
  parsePlace,
  getPlaceMultiplier,
  formatMoney,
  resolveActiveTierCutoff,
} from "./primitives.mjs";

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
      rafflePrizes: [],
      estimatedWinners: 0,
      feelGoodPct: 0,
    };
  }

  const buckets = new Array(nPlayers).fill(0);
  const positionPrizes = Array.from({ length: nPlayers }, () => []);
  const rafflePrizes = [];
  let assignedTotal = 0;
  let unassignedValue = 0;
  let rafflePoolMarket = 0;
  let raffleUnits = 0;

  for (const item of Array.isArray(prizeItems) ? prizeItems : []) {
    const parsed = parsePlace(item?.place, nPlayers);
    const isRaffle =
      parsed.kind === 'raffle' || (item?.kind === 'raffle' && parsed.kind === 'unknown');
    const qty = Math.max(1, Math.floor(toNum(item?.qty) ?? 1));
    let val = toNum(item?.marketLineTotal) ?? toNum(item?.lineTotal);
    if (val === null) {
      const unit =
        toNum(item?.marketUnit) ??
        toNum(item?.unitPrice) ??
        toNum(item?.manualPrice) ??
        calcPrizeUnitPrice(item).marketPrice;
      const mult = parsed.kind === 'all' ? nPlayers : getPlaceMultiplier(item?.place, nPlayers);
      val = round2(unit * qty * mult);
    }
    if (val <= 0) continue;
    const baseEntry = {
      name: String(item?.name || 'Premio'),
      kind: String(item?.kind || 'custom'),
      qty,
      imageSmall: typeof item?.imageSmall === 'string' ? item.imageSmall : '',
      imageUrl: typeof item?.imageUrl === 'string' ? item.imageUrl : '',
    };
    if (isRaffle) {
      rafflePoolMarket += val;
      raffleUnits += qty;
      rafflePrizes.push({ ...baseEntry, value: round2(val) });
      continue;
    }
    if (parsed.kind === 'unknown' || parsed.from === null || parsed.to === null) {
      unassignedValue += val;
      continue;
    }
    const count = parsed.to - parsed.from + 1;
    const share = val / count;
    const entry = { ...baseEntry, value: round2(share) };
    for (let pos = parsed.from; pos <= parsed.to; pos += 1) {
      buckets[pos - 1] += share;
      positionPrizes[pos - 1].push(entry);
    }
    assignedTotal += val;
  }

  const positions = buckets.map((rawVal, idx) => {
    const value = round2(rawVal);
    const net = round2(value - fee);
    const roiPct = fee > 0 ? round2(((value - fee) / fee) * 100) : null;
    return { position: idx + 1, value, net, roiPct, prizes: positionPrizes[idx] };
  });

  const prizeSig = (list) =>
    list.map((it) => `${it.name}|${it.qty}|${it.value}|${it.imageSmall}`).join(';');

  const groups = [];
  for (const pos of positions) {
    const sig = prizeSig(pos.prizes);
    const prev = groups[groups.length - 1];
    if (prev && Math.abs(prev.value - pos.value) <= 0.005 && prev._sig === sig) {
      prev.to = pos.position;
    } else {
      groups.push({
        from: pos.position,
        to: pos.position,
        value: pos.value,
        net: pos.net,
        roiPct: pos.roiPct,
        prizes: pos.prizes,
        _sig: sig,
      });
    }
  }
  for (const g of groups) delete g._sig;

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
    rafflePrizes,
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
  const items = Array.isArray(prizeItems) ? prizeItems : [];
  const activeCutoff = resolveActiveTierCutoff(items, n);
  for (const item of items) {
    const mp = Math.max(0, Math.floor(toNum(item?.minPlayers) ?? 0));
    if (mp === activeCutoff) {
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
