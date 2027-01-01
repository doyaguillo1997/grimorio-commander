import {
  toNum,
  round2,
  calcPrizeUnitPrice,
  roundUpToStep,
  normalizeProfitMode,
  getPlaceMultiplier,
  formatMoney,
  resolveActiveTierCutoff,
} from "./primitives.mjs";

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
    const activeCutoff = resolveActiveTierCutoff(prizes, nPlayers);
    for (const p of prizes) {
      if (!p || p.kind === 'voucher') continue;
      const mp = Math.max(0, Math.floor(toNum(p.minPlayers) ?? 0));
      if (mp !== activeCutoff) continue;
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
