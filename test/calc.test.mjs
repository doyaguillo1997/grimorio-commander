import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CEDH_TOP_STAPLE_NAMES,
  MAX_PRIZE_MARGIN_PCT,
  TOURNAMENT_FORMATS,
  buildCommanderExampleLists,
  buildFormatExampleLists,
  buildCreditPrizeItems,
  buildTournamentRecord,
  calcBreakEvenSeries,
  calcCedhDistribution,
  calcCostAtPlayers,
  calcCreditPotAvailable,
  calcExampleCardCost,
  calcMatchStructure,
  calcPayouts,
  calcPrizeMarginContribution,
  calcPrizeUnitPrice,
  calcProfitTargetAdvice,
  calcSwiss1v1Distribution,
  calcTemporalInsights,
  calcTournament,
  calcVoucherDistribution,
  copyTierPrizes,
  getFormatMeta,
  getMarketPrice,
  getPlaceMultiplier,
  isCedhStaple,
  isOldOrReservedCard,
  parsePlace,
  roundUpToStep,
  solveCreditTournamentEquilibrium,
} from '../public/calc.mjs';
import {
  buildSaltMap,
  getCardSaltScore,
  sortCardsBySalt,
} from '../public/salt-scores.mjs';
import {
  buildMetaStaplesMap,
  extractMtgTop8MetaId,
  getCardMetaInfo,
  getTopMetaNames,
  parseMtgTop8TopCardsHtml,
  sortCardsByMeta,
} from '../public/meta-staples.mjs';

test('getMarketPrice picks currency & finish with opposite-finish fallback', () => {
  const prices = { eur: '12.50', eur_foil: null, usd: '14.00', usd_foil: '25.00' };
  assert.deepEqual(getMarketPrice(prices, 'eur', 'nonfoil'), { price: 12.5, key: 'eur' });
  assert.deepEqual(getMarketPrice(prices, 'eur', 'foil'), { price: 12.5, key: 'eur' });
  assert.deepEqual(getMarketPrice(prices, 'usd', 'foil'), { price: 25, key: 'usd_foil' });
  assert.deepEqual(getMarketPrice({}, 'eur', 'nonfoil'), { price: null, key: null });
});

test('calcPrizeUnitPrice prefers manualPrice over Scryfall price and exposes marketPrice', () => {
  const card = { finish: 'nonfoil', prices: { eur: '10.00' }, manualPrice: 7.5 };
  assert.deepEqual(calcPrizeUnitPrice(card, 'eur'), {
    unitPrice: 7.5,
    priceSource: 'manual',
    priceKey: null,
    marketPrice: 10,
  });
  assert.deepEqual(calcPrizeUnitPrice({ finish: 'nonfoil', prices: { eur: '10.00' } }, 'eur'), {
    unitPrice: 10,
    priceSource: 'scryfall',
    priceKey: 'eur',
    marketPrice: 10,
  });
  assert.deepEqual(calcPrizeUnitPrice({ finish: 'nonfoil', prices: {} }, 'eur'), {
    unitPrice: 0,
    priceSource: 'missing',
    priceKey: null,
    marketPrice: 0,
  });
});

test('roundUpToStep rounds up without floating point overshoot', () => {
  assert.equal(roundUpToStep(10, 5), 10);
  assert.equal(roundUpToStep(10.01, 1), 11);
  assert.equal(roundUpToStep(10.1, 0.5), 10.5);
  assert.equal(roundUpToStep(10.123, 0), 10.12);
});

test('parsePlace handles singles, ranges, top N, all, raffle and unknown', () => {
  assert.deepEqual(parsePlace('1º', 8), { kind: 'range', from: 1, to: 1 });
  assert.deepEqual(parsePlace('3º-4º', 8), { kind: 'range', from: 3, to: 4 });
  assert.deepEqual(parsePlace('Top 8', 6), { kind: 'range', from: 1, to: 6 });
  assert.deepEqual(parsePlace('Participación', 8), { kind: 'all', from: 1, to: 8 });
  assert.deepEqual(parsePlace('Sorteo', 8), { kind: 'raffle', from: 1, to: 8 });
  assert.deepEqual(parsePlace('xyz', 8), { kind: 'unknown', from: null, to: null });
  assert.deepEqual(parsePlace('10º', 8), { kind: 'unknown', from: null, to: null });
});

test('calcPayouts distributes market prize value and groups identical positions', () => {
  const res = calcPayouts(
    [
      { place: '1º', marketLineTotal: 40, lineTotal: 30 },
      { place: '2º', marketLineTotal: 20, lineTotal: 20 },
      { place: '3º-4º', marketLineTotal: 20, lineTotal: 20 },
    ],
    8,
    10
  );
  assert.deepEqual(
    res.positions.map((p) => p.value),
    [40, 20, 10, 10, 0, 0, 0, 0]
  );
  assert.equal(res.groups.length, 4);
  assert.deepEqual(
    res.groups.map((g) => [g.from, g.to, g.value]),
    [
      [1, 1, 40],
      [2, 2, 20],
      [3, 4, 10],
      [5, 8, 0],
    ]
  );
  assert.equal(res.paidPlayers, 4);
  assert.equal(res.recoverEntryCount, 4);
  assert.equal(res.expectedValue, 10);
  assert.equal(res.expectedNet, 0);
  assert.equal(res.unassignedValue, 0);
});

test('calcBreakEvenSeries computes break-even and profit curve per fee', () => {
  const [series] = calcBreakEvenSeries({ totalCost: 100, entryFees: [10], maxPlayers: 12 });
  assert.equal(series.fee, 10);
  assert.equal(series.breakEven, 10);
  assert.equal(series.points.length, 13);
  assert.equal(series.points[12].revenue, 120);
  assert.equal(series.points[12].profit, 20);
});

test('calcTournament tracks market vs acquisition cost savings and budget usage', () => {
  const res = calcTournament({
    players: 8,
    currency: 'eur',
    profitMode: 'entry',
    fixedEntryFee: 10,
    prizeBudget: 15,
    prizes: [
      { id: '1', name: 'Card', qty: 1, place: '1º', prices: { eur: '10.00' }, manualPrice: 7.5 },
    ],
  });
  assert.equal(res.prizeTotal, 7.5);
  assert.equal(res.prizeMarketTotal, 10);
  assert.equal(res.acquisitionSavings, 2.5);
  assert.equal(res.playerReturnPct, 12.5);
  assert.equal(res.budgetUsedPct, 50);
});

test('calcTournament fixed profit mode computes entry fee and actual profit after rounding', () => {
  const res = calcTournament({
    players: 8,
    currency: 'eur',
    profitMode: 'fixed',
    targetProfit: 20,
    extraCosts: 10,
    roundingStep: 1,
    prizes: [
      { id: '1', name: 'Sheoldred', qty: 1, finish: 'nonfoil', prices: { eur: '60.00' } },
      { id: '2', name: 'Bolt', qty: 2, finish: 'nonfoil', prices: { eur: '5.00' } },
    ],
  });
  assert.equal(res.prizeTotal, 70);
  assert.equal(res.totalItems, 3);
  assert.equal(res.totalCost, 80);
  assert.equal(res.requiredRevenue, 100);
  assert.equal(res.rawEntryFee, 12.5);
  assert.equal(res.entryFee, 13);
  assert.equal(res.actualRevenue, 104);
  assert.equal(res.actualProfit, 24);
  assert.equal(res.breakEvenPlayers, 7);
});

test('calcTournament percent margin mode works', () => {
  const res = calcTournament({
    players: 10,
    currency: 'usd',
    profitMode: 'percent',
    targetProfitPct: 25,
    extraCosts: 20,
    roundingStep: 0.5,
    prizes: [{ id: '1', name: 'Card', qty: 1, prices: { usd: '80.00' } }],
  });
  assert.equal(res.totalCost, 100);
  assert.equal(res.requiredRevenue, 125);
  assert.equal(res.entryFee, 12.5);
  assert.equal(res.actualProfit, 25);
  assert.equal(res.profitMarginPct, 25);
});

test('calcTournament fixed entry mode reports negative profit when underpriced', () => {
  const res = calcTournament({
    players: 4,
    currency: 'eur',
    profitMode: 'entry',
    fixedEntryFee: 10,
    extraCosts: 0,
    prizes: [{ id: '1', name: 'Card', qty: 1, prices: { eur: '50.00' } }],
  });
  assert.equal(res.actualRevenue, 40);
  assert.equal(res.actualProfit, -10);
  assert.equal(res.breakEvenPlayers, 5);
});

test('calcTournament handles zero players safely', () => {
  const res = calcTournament({
    players: 0,
    profitMode: 'fixed',
    targetProfit: 20,
    prizes: [{ id: '1', name: 'Card', qty: 1, prices: { eur: '10.00' } }],
  });
  assert.equal(res.entryFee, 0);
  assert.equal(res.actualRevenue, 0);
  assert.equal(res.breakEvenPlayers, null);
  assert.equal(res.budgetUsedPct, null);
  assert.equal(res.payouts.raffleUnits, 0);
  assert.equal(res.payouts.rafflePoolMarket, 0);
  assert.equal(res.payouts.raffleExpectedValue, 0);
  assert.equal(res.payouts.estimatedWinners, 0);
  assert.equal(res.payouts.feelGoodPct, 0);
});

test('calcPrizeUnitPrice handles voucher with store margin and manualCost override', () => {
  const voucher = { kind: 'voucher', faceValue: 20, storeMarginPct: 40 };
  assert.deepEqual(calcPrizeUnitPrice(voucher, 'eur'), {
    unitPrice: 12,
    priceSource: 'voucher',
    priceKey: null,
    marketPrice: 20,
  });

  const voucherOverride = {
    kind: 'voucher',
    faceValue: 20,
    storeMarginPct: 40,
    manualCost: 10.5,
  };
  assert.deepEqual(calcPrizeUnitPrice(voucherOverride, 'eur'), {
    unitPrice: 10.5,
    priceSource: 'voucher',
    priceKey: null,
    marketPrice: 20,
  });

  const manualWithMarket = { kind: 'custom', manualPrice: 5, marketValue: 12 };
  assert.deepEqual(calcPrizeUnitPrice(manualWithMarket, 'eur'), {
    unitPrice: 5,
    priceSource: 'manual',
    priceKey: null,
    marketPrice: 12,
  });
});

test('calcTournament & calcPayouts handle sealed, voucher, and raffle dead stock metrics', () => {
  const res = calcTournament({
    players: 10,
    currency: 'eur',
    profitMode: 'entry',
    fixedEntryFee: 10,
    prizes: [
      { id: 'v1', name: 'Vale 20€', kind: 'voucher', place: '1º', qty: 1, faceValue: 20, storeMarginPct: 40 },
      { id: 's1', name: 'Sobre Play', kind: 'sealed', place: '2º', qty: 2, manualCost: 3, marketValue: 5 },
      { id: 'r1', name: 'Funda Dead Stock', kind: 'raffle', place: 'Sorteo', qty: 3, manualCost: 4, marketValue: 15 },
    ],
  });

  // Cost: voucher 12 + sealed 6 + raffle 12 = 30
  // Market: voucher 20 + sealed 10 + raffle 45 = 75
  assert.equal(res.prizeTotal, 30);
  assert.equal(res.prizeMarketTotal, 75);
  assert.equal(res.prizeLeverageRatio, 2.5);
  assert.equal(res.deadStockLiquidatedCost, 12);
  assert.equal(res.deadStockLiquidatedMarket, 45);
  assert.equal(res.voucherReinvestedMarket, 20);
  assert.deepEqual(res.costMix.vouchers, { cost: 12, market: 20, items: 1 });
  assert.deepEqual(res.costMix.sealed, { cost: 6, market: 10, items: 2 });
  assert.deepEqual(res.costMix.raffleStock, { cost: 12, market: 45, items: 3 });
  assert.equal(res.prizeItems[0].category, 'vouchers');
  assert.equal(res.prizeItems[1].category, 'sealed');
  assert.equal(res.prizeItems[2].category, 'raffleStock');

  // Guaranteed positions: 1st = 20, 2nd = 10, rest = 0 (raffle excluded from buckets)
  assert.equal(res.payouts.positions[0].value, 20);
  assert.equal(res.payouts.positions[1].value, 10);
  assert.equal(res.payouts.positions[2].value, 0);
  assert.equal(res.payouts.paidPlayers, 2);
  assert.equal(res.payouts.raffleUnits, 3);
  assert.equal(res.payouts.rafflePoolMarket, 45);
  assert.equal(res.payouts.raffleExpectedValue, 4.5);
  assert.equal(res.payouts.estimatedWinners, 5);
  assert.equal(res.payouts.feelGoodPct, 50);
  assert.equal(res.feelGoodPct, 50);
  assert.equal(res.estimatedWinners, 5);
  // Total EV = (30 guaranteed + 45 raffle) / 10 = 7.5
  assert.equal(res.payouts.expectedValue, 7.5);
  assert.equal(res.payouts.expectedNet, -2.5);
});

test('buildTournamentRecord normalizes defaults, planned vs actual players, and metrics', () => {
  const rec = buildTournamentRecord({
    format: '  Commander ',
    eventType: 'FNM',
    playedAt: '2026-03-14',
    plannedPlayers: 12,
    actualPlayers: 10,
    tags: '  casual, promo, casual,  ',
    notes: '  Buen ambiente  ',
    config: {
      currency: 'eur',
      profitMode: 'entry',
      fixedEntryFee: 12,
      extraCosts: 10,
      prizes: [
        { id: '1', name: 'Vale', kind: 'voucher', place: '1º', qty: 1, faceValue: 20, storeMarginPct: 40 },
        { id: '2', name: 'Raffle', kind: 'raffle', qty: 2, manualCost: 4, marketValue: 15 },
      ],
    },
  });

  assert.equal(rec.name, 'Torneo COMMANDER');
  assert.equal(rec.format, 'commander');
  assert.equal(rec.eventType, 'fnm');
  assert.equal(rec.playedAt, '2026-03-14');
  assert.equal(rec.plannedPlayers, 12);
  assert.equal(rec.actualPlayers, 10);
  assert.deepEqual(rec.tags, ['casual', 'promo']);
  assert.equal(rec.notes, 'Buen ambiente');
  assert.equal(rec.currency, 'eur');
  assert.equal(rec.config.players, 10);

  // Revenue: 120, Prize cost: 12 + 8 = 20, Extra: 10, Total cost: 30, Net profit: 90
  assert.equal(rec.metrics.actualRevenue, 120);
  assert.equal(rec.metrics.prizeCost, 20);
  assert.equal(rec.metrics.prizeMarket, 50);
  assert.equal(rec.metrics.totalCost, 30);
  assert.equal(rec.metrics.netProfit, 90);
  assert.equal(rec.metrics.prizeLeverageRatio, 2.5);
  assert.equal(rec.metrics.deadStockLiquidatedCost, 8);
  assert.equal(rec.metrics.deadStockLiquidatedMarket, 30);
  assert.equal(rec.metrics.voucherReinvestedMarket, 20);
  assert.equal(rec.metrics.raffleUnits, 2);
  assert.equal(rec.metrics.estimatedWinners, 3);
  assert.equal(rec.metrics.feelGoodPct, 30);
});

test('calcTemporalInsights aggregates multi-month, multi-format, currency filter, prizeMix and recommendations', () => {
  const r1 = {
    id: 't1',
    createdAt: '2026-01-10T20:00:00Z',
    ...buildTournamentRecord({
      name: 'Modern Enero',
      format: 'modern',
      eventType: 'weekly',
      playedAt: '2026-01-10',
      plannedPlayers: 12,
      actualPlayers: 10,
      config: {
        currency: 'eur',
        profitMode: 'entry',
        fixedEntryFee: 10,
        prizes: [
          { id: 'v1', name: 'Vale', kind: 'voucher', place: '1º', qty: 1, faceValue: 20, storeMarginPct: 40 },
          { id: 'r1', name: 'Raffle', kind: 'raffle', place: 'Sorteo', qty: 1, manualCost: 4, marketValue: 15 },
        ],
      },
    }),
  };

  const r2 = {
    id: 't2',
    createdAt: '2026-02-05T20:00:00Z',
    ...buildTournamentRecord({
      name: 'Pauper Febrero',
      format: 'pauper',
      eventType: 'fnm',
      playedAt: '2026-02-05',
      plannedPlayers: 10,
      actualPlayers: 6,
      config: {
        currency: 'eur',
        profitMode: 'entry',
        fixedEntryFee: 5,
        prizes: [
          { id: 'c1', name: 'Carta', kind: 'card', place: '1º', qty: 1, prices: { eur: '40.00' } },
        ],
      },
    }),
  };

  const rUsd = {
    id: 't3',
    createdAt: '2026-02-12T20:00:00Z',
    ...buildTournamentRecord({
      name: 'Draft USD',
      format: 'draft',
      playedAt: '2026-02-12',
      plannedPlayers: 8,
      actualPlayers: 8,
      config: {
        currency: 'usd',
        profitMode: 'entry',
        fixedEntryFee: 15,
        prizes: [{ id: 's1', name: 'Sobres', kind: 'sealed', place: '1º', qty: 2, manualCost: 10, marketValue: 15 }],
      },
    }),
  };

  // Pass unsorted to verify chronological ordering
  const insights = calcTemporalInsights([r2, rUsd, r1], 'eur');

  assert.equal(insights.currency, 'eur');
  assert.equal(insights.excludedOtherCurrency, 1);
  assert.equal(insights.totals.tournamentCount, 2);
  assert.equal(insights.totals.totalPlayers, 16);
  assert.equal(insights.totals.avgPlayers, 8);
  // r1: rev 100, cost 16, profit 84; r2: rev 30, cost 40, profit -10
  assert.equal(insights.totals.totalRevenue, 130);
  assert.equal(insights.totals.totalCost, 56);
  assert.equal(insights.totals.totalNetProfit, 74);
  assert.equal(insights.totals.underBreakEvenCount, 1);
  // Attendance deltas: (10-12)=-2 and (6-10)=-4 => avg -3
  assert.equal(insights.totals.avgAttendanceDelta, -3);
  assert.equal(insights.totals.totalDeadStockLiquidatedCost, 4);
  assert.equal(insights.totals.totalDeadStockLiquidatedMarket, 15);
  assert.equal(insights.totals.totalVoucherReinvestedMarket, 20);

  // Timeline ordered chronologically
  assert.deepEqual(
    insights.timeline.map((t) => t.id),
    ['t1', 't2']
  );

  // byMonth ascending
  assert.equal(insights.byMonth.length, 2);
  assert.equal(insights.byMonth[0].month, '2026-01');
  assert.equal(insights.byMonth[0].netProfit, 84);
  assert.equal(insights.byMonth[1].month, '2026-02');
  assert.equal(insights.byMonth[1].netProfit, -10);

  // byFormat sorted by totalNetProfit desc
  assert.equal(insights.byFormat[0].format, 'modern');
  assert.equal(insights.byFormat[0].totalNetProfit, 84);
  assert.equal(insights.byFormat[1].format, 'pauper');
  assert.equal(insights.byFormat[1].totalNetProfit, -10);

  // prizeMix
  assert.deepEqual(insights.prizeMix.vouchers, { cost: 12, market: 20 });
  assert.deepEqual(insights.prizeMix.raffleStock, { cost: 4, market: 15 });
  assert.deepEqual(insights.prizeMix.cards, { cost: 40, market: 40 });
  assert.deepEqual(insights.prizeMix.sealed, { cost: 0, market: 0 });
  assert.deepEqual(insights.prizeMix.other, { cost: 0, market: 0 });

  // Recommendations: 2 to 5 actionable Spanish strings
  assert.ok(insights.recommendations.length >= 2 && insights.recommendations.length <= 5);
  assert.ok(insights.recommendations.some((r) => /MODERN/.test(r)));
  assert.ok(insights.recommendations.some((r) => /PAUPER/.test(r)));

  // Empty records
  const empty = calcTemporalInsights([], 'eur');
  assert.equal(empty.totals.tournamentCount, 0);
  assert.deepEqual(empty.recommendations, []);
});

test('buildTournamentRecord and calcTournament preserve card condition, collectorNumber and releasedAt', () => {
  const prize = {
    id: 'old-1',
    kind: 'card',
    name: 'Black Lotus',
    setCode: 'LEA',
    collectorNumber: '123',
    releasedAt: '1994-01-01',
    condition: 'PL',
    place: '1º',
    qty: 1,
    prices: { eur: '100' },
  };
  const tour = calcTournament({ players: 8, currency: 'eur', profitMode: 'fixed', targetProfit: 20, prizes: [prize] });
  assert.equal(tour.prizeItems[0].condition, 'PL');
  assert.equal(tour.prizeItems[0].collectorNumber, '123');
  assert.equal(tour.prizeItems[0].releasedAt, '1994-01-01');

  const rec = buildTournamentRecord({
    format: 'vintage',
    config: { players: 8, currency: 'eur', profitMode: 'fixed', targetProfit: 20, prizes: [prize] },
  });
  assert.equal(rec.config.prizes[0].condition, 'PL');
  assert.equal(rec.config.prizes[0].collectorNumber, '123');
  assert.equal(rec.config.prizes[0].releasedAt, '1994-01-01');
});

test('calcTournament applies minPlayers tier cutoffs (replacement) and stepped calcCostAtPlayers', () => {
  const prizes = [
    { id: 'base', kind: 'card', name: 'Base', qty: 1, prices: { eur: '20' } },
    { id: 't16', kind: 'card', name: 'Cut 16', qty: 1, minPlayers: 16, prices: { eur: '50' } },
    { id: 't32', kind: 'card', name: 'Cut 32', qty: 1, minPlayers: 32, prices: { eur: '100' } },
  ];
  const r8 = calcTournament({ players: 8, currency: 'eur', profitMode: 'fixed', targetProfit: 20, extraCosts: 10, prizes });
  assert.equal(r8.prizeTotal, 20);
  assert.equal(r8.activeTierCutoff, 0);
  assert.deepEqual(r8.tierCutoffs, [16, 32]);
  assert.equal(r8.tierScenarios.length, 2);
  assert.equal(r8.prizeItems[0].active, true);
  assert.equal(r8.prizeItems[1].active, false);
  assert.equal(r8.prizeItems[2].active, false);

  const r16 = calcTournament({ players: 16, currency: 'eur', profitMode: 'fixed', targetProfit: 20, extraCosts: 10, prizes });
  assert.equal(r16.prizeTotal, 50);
  assert.equal(r16.activeTierCutoff, 16);
  assert.equal(r16.prizeItems[0].active, false);
  assert.equal(r16.prizeItems[1].active, true);
  assert.equal(r16.prizeItems[2].active, false);

  const r32 = calcTournament({ players: 32, currency: 'eur', profitMode: 'fixed', targetProfit: 20, extraCosts: 10, prizes });
  assert.equal(r32.prizeTotal, 100);
  assert.equal(r32.activeTierCutoff, 32);
  assert.equal(r32.prizeItems[0].active, false);
  assert.equal(r32.prizeItems[1].active, false);
  assert.equal(r32.prizeItems[2].active, true);

  assert.equal(calcCostAtPlayers(r8.prizeItems, 10, 8), 30);
  assert.equal(calcCostAtPlayers(r8.prizeItems, 10, 16), 60);
  assert.equal(calcCostAtPlayers(r8.prizeItems, 10, 32), 110);
});

test('calcProfitTargetAdvice flags unrealistic profit target and ok target', () => {
  const bad = calcProfitTargetAdvice({
    profitMode: 'fixed',
    targetProfit: 1000,
    totalCost: 200,
    extraCosts: 0,
    prizeMarketTotal: 200,
    actualRevenue: 1200,
    playerReturnPct: 16.7,
    currency: 'eur',
  });
  assert.equal(bad.severity, 'unrealistic');
  assert.equal(bad.minPrizeMarket, 2000);
  assert.equal(bad.missingMarket, 1800);
  assert.equal(bad.suggestedSlots.length, 3);
  assert.ok(bad.stapleRange.min > 0);

  const ok = calcProfitTargetAdvice({
    profitMode: 'fixed',
    targetProfit: 1000,
    totalCost: 3000,
    extraCosts: 0,
    prizeMarketTotal: 3000,
    actualRevenue: 4000,
    playerReturnPct: 75,
    currency: 'eur',
  });
  assert.equal(ok.severity, 'ok');
});

test('calcVoucherDistribution computes store cost, profit and trims small fields', () => {
  const res = calcVoucherDistribution({
    revenue: 160,
    players: 16,
    entryFee: 10,
    distributePct: 100,
    storeMarginPct: 40,
    preset: 'top4',
    roundingStep: 1,
  });
  assert.equal(res.poolFaceValue, 160);
  assert.ok(res.allocatedFace <= 160);
  assert.equal(res.storeRealCost, Math.round(res.allocatedFace * 0.6 * 100) / 100);
  assert.equal(res.storeNetProfit, Math.round((160 - res.storeRealCost) * 100) / 100);
  assert.deepEqual(
    res.rows.map((r) => r.place),
    ['1º', '2º', '3º-4º']
  );

  const small = calcVoucherDistribution({
    revenue: 30,
    players: 3,
    entryFee: 10,
    distributePct: 100,
    storeMarginPct: 40,
    preset: 'top4',
    roundingStep: 1,
  });
  assert.equal(small.rows[2].recipients, 1);
  assert.ok(small.allocatedFace <= 30);
});

test('getPlaceMultiplier multiplies range places without changing Raffle or Participation', () => {
  assert.equal(getPlaceMultiplier('1º'), 1);
  assert.equal(getPlaceMultiplier('3º-4º'), 2);
  assert.equal(getPlaceMultiplier('5º-8º'), 4);
  assert.equal(getPlaceMultiplier('Top 8'), 8);
  assert.equal(getPlaceMultiplier('Sorteo'), 1);
  assert.equal(getPlaceMultiplier('Participación'), 1);

  const res = calcTournament({
    players: 8,
    currency: 'eur',
    profitMode: 'entry',
    fixedEntryFee: 10,
    prizes: [{ id: 'r1', kind: 'card', name: 'Staple', qty: 1, place: '5º-8º', prices: { eur: '10' } }],
  });
  assert.equal(res.prizeItems[0].placeMultiplier, 4);
  assert.equal(res.prizeItems[0].totalQty, 4);
  assert.equal(res.prizeItems[0].lineTotal, 40);
  assert.equal(res.prizeTotal, 40);
  assert.equal(res.totalItems, 4);
  assert.equal(res.payouts.positions[4].value, 10);
  assert.equal(res.payouts.positions[7].value, 10);
});

test('calcCedhDistribution splits pod bounties and standings pool with overflow check', () => {
  const res = calcCedhDistribution({
    players: 16,
    entryFee: 15,
    rounds: 3,
    podPrize: 15,
    drawRatePct: 0,
    distributePct: 100,
    storeMarginPct: 0,
    topPreset: 'cedh_top4_55',
    roundingStep: 1,
  });
  assert.equal(res.grossRevenue, 240);
  assert.equal(res.podsPerRound, 4);
  assert.equal(res.totalPods, 12);
  assert.equal(res.wonPods, 12);
  assert.equal(res.bountyPool, 180);
  assert.equal(res.positionPool, 60);
  assert.equal(res.bountyOverflow, 0);
  const firstBonus = res.standingsRows[0].perPlayer;
  assert.equal(res.winMatrix.length, 4);
  assert.equal(res.winMatrix[3].champion.total, 45 + firstBonus);

  const over = calcCedhDistribution({
    players: 16,
    entryFee: 15,
    rounds: 4,
    podPrize: 15,
    drawRatePct: 0,
    distributePct: 80,
  });
  assert.ok(over.bountyOverflow > 0);
  assert.equal(over.positionPool, 0);
});

test('calcTournament merges tierTargets and reports addedCost/addedMarket per cutoff', () => {
  const res = calcTournament({
    players: 16,
    currency: 'eur',
    profitMode: 'entry',
    fixedEntryFee: 10,
    tierTargets: [32, 64],
    prizes: [
      { id: 'b', kind: 'card', name: 'Base', qty: 1, prices: { eur: '20' } },
      { id: 't32', kind: 'card', name: 'Extra 32', qty: 1, minPlayers: 32, prices: { eur: '50' } },
    ],
  });
  assert.deepEqual(res.tierCutoffs, [32, 64]);
  assert.equal(res.tierScenarios.length, 2);
  assert.equal(res.tierScenarios[0].minPlayers, 32);
  assert.equal(res.tierScenarios[0].addedCost, 50);
  assert.equal(res.tierScenarios[1].minPlayers, 64);
  assert.equal(res.tierScenarios[1].addedCost, 0);
});

test('isOldOrReservedCard and calcExampleCardCost apply +20% to reserved and <=2003 cards', () => {
  const modern = { name: 'Sol Ring', reserved: false, releasedAt: '2024-06-01', prices: { eur: '10.00' } };
  const old = { name: 'Ancient Tomb', reserved: false, releasedAt: '1997-10-14', prices: { eur: '100.00' } };
  const rl = { name: 'Mox Diamond', reserved: true, releasedAt: '1998-03-02', prices: { eur: '500.00' } };
  const rlNew = { name: 'Wheel Demo', reserved: true, releasedAt: '2022-01-01', prices: { eur: '50.00' } };

  assert.deepEqual(isOldOrReservedCard(modern), { isReserved: false, isOld: false, hasSurcharge: false });
  assert.deepEqual(isOldOrReservedCard(old), { isReserved: false, isOld: true, hasSurcharge: true });
  assert.deepEqual(isOldOrReservedCard(rl), { isReserved: true, isOld: true, hasSurcharge: true });
  assert.deepEqual(isOldOrReservedCard(rlNew), { isReserved: true, isOld: false, hasSurcharge: true });

  assert.equal(calcExampleCardCost(modern, 'eur').effectiveCost, 10);
  assert.equal(calcExampleCardCost(modern, 'eur').surchargePct, 0);
  assert.equal(calcExampleCardCost(old, 'eur').effectiveCost, 120);
  assert.equal(calcExampleCardCost(old, 'eur').surchargePct, 20);
  assert.equal(calcExampleCardCost(rl, 'eur').effectiveCost, 600);
  assert.equal(calcExampleCardCost(rlNew, 'eur').effectiveCost, 60);
});

test('buildCommanderExampleLists respects 100/85/75% budgets and RL toggle with +20%', () => {
  const cards = [
    { name: 'Mox Diamond', reserved: true, releasedAt: '1998-03-02', prices: { eur: '80.00' } }, // eff 96
    { name: 'Ancient Tomb', reserved: false, releasedAt: '1997-10-14', prices: { eur: '50.00' } }, // eff 60
    { name: 'Demonic Tutor', reserved: false, releasedAt: '2023-08-04', prices: { eur: '40.00' } },
    { name: 'Rhystic Study', reserved: false, releasedAt: '2023-09-08', prices: { eur: '35.00' } },
    { name: 'Smothering Tithe', reserved: false, releasedAt: '2023-09-08', prices: { eur: '30.00' } },
    { name: 'Cyclonic Rift', reserved: false, releasedAt: '2023-08-04', prices: { eur: '28.00' } },
    { name: 'Deflecting Swat', reserved: false, releasedAt: '2023-08-04', prices: { eur: '25.00' } },
    { name: 'Fierce Guardianship', reserved: false, releasedAt: '2023-08-04', prices: { eur: '22.00' } },
    { name: 'Boseiju, Who Endures', reserved: false, releasedAt: '2022-02-18', prices: { eur: '18.00' } },
    { name: 'Esper Sentinel', reserved: false, releasedAt: '2021-06-18', prices: { eur: '16.00' } },
    { name: 'Swan Song', reserved: false, releasedAt: '2023-08-04', prices: { eur: '10.00' } },
    { name: 'Mystic Remora', reserved: false, releasedAt: '2023-01-13', prices: { eur: '8.00' } },
  ];

  for (const pct of [100, 85, 75]) {
    const noRl = buildCommanderExampleLists({
      cards,
      revenue: 240,
      players: 16,
      entryFee: 15,
      budgetPct: pct,
      includeReserved: false,
      currency: 'eur',
    });
    assert.equal(noRl.targetBudget, Math.round(240 * pct) / 100);
    assert.equal(noRl.lists.length, 5);
    assert.equal(noRl.lists.filter((l) => !l.isCedh).length, 3);
    assert.equal(noRl.lists.filter((l) => l.isCedh).length, 2);
    for (const list of noRl.lists) {
      assert.ok(list.totalEffectiveCost <= noRl.targetBudget + 0.01);
      assert.equal(list.hasReserved, false);
      assert.ok(list.items.every((i) => !i.isReserved));
    }
  }

  const withRl = buildCommanderExampleLists({
    cards,
    revenue: 240,
    players: 16,
    entryFee: 15,
    budgetPct: 100,
    includeReserved: true,
    currency: 'eur',
  });
  const podFinal = withRl.lists[0];
  assert.ok(podFinal.totalEffectiveCost <= 240.01);
  assert.equal(podFinal.hasReserved, true);
  const rlItem = podFinal.items.find((i) => i.isReserved);
  assert.equal(rlItem.surchargePct, 20);
  assert.equal(rlItem.effectiveUnit, 96);
});

test('calcTournament keeps entryFee invariant across tiers and checks chained incremental coverage', () => {
  const prizes = [
    { id: 'base', kind: 'card', name: 'Base Prize', qty: 1, prices: { eur: '120' } },
    { id: 't32', kind: 'card', name: 'Tier 32 Prize', qty: 1, minPlayers: 32, prices: { eur: '260' } },
    { id: 't48', kind: 'card', name: 'Tier 48 Prize', qty: 1, minPlayers: 48, prices: { eur: '560' } },
  ];

  // Base 16 players, targetProfit 40, baseCost 120 => required 160 => entry 10 €
  const at16 = calcTournament({
    basePlayers: 16,
    players: 16,
    currency: 'eur',
    profitMode: 'fixed',
    targetProfit: 40,
    roundingStep: 1,
    prizes,
  });
  const at32 = calcTournament({
    basePlayers: 16,
    players: 32,
    currency: 'eur',
    profitMode: 'fixed',
    targetProfit: 40,
    roundingStep: 1,
    prizes,
  });
  const at48 = calcTournament({
    basePlayers: 16,
    players: 48,
    currency: 'eur',
    profitMode: 'fixed',
    targetProfit: 40,
    roundingStep: 1,
    prizes,
  });

  assert.equal(at16.entryFee, 10);
  assert.equal(at32.entryFee, 10);
  assert.equal(at48.entryFee, 10);

  const s32 = at16.tierScenarios[0];
  assert.equal(s32.prevPlayers, 16);
  assert.equal(s32.deltaPlayers, 16);
  assert.equal(s32.incrementalRevenue, 160);
  assert.equal(s32.prizeCost, 260);
  assert.equal(s32.incrementalBalance, 20);
  assert.equal(s32.isCovered, true);

  const s48 = at16.tierScenarios[1];
  assert.equal(s48.prevPlayers, 32);
  assert.equal(s48.deltaPlayers, 16);
  assert.equal(s48.incrementalRevenue, 160);
  assert.equal(s48.prizeCost, 560);
  assert.equal(s48.incrementalBalance, -140);
  assert.equal(s48.isCovered, false);
});

test('buildCommanderExampleLists generates 2 cEDH meta lists from cedhCards with budgets, RL toggle and +20%', () => {
  assert.ok(CEDH_TOP_STAPLE_NAMES.length >= 80);
  assert.equal(isCedhStaple("Thassa's Oracle"), true);
  assert.equal(isCedhStaple('Force of Will'), true);
  assert.equal(isCedhStaple('Colossal Dreadmaw'), false);

  const generalOnly = [
    { name: 'Casual Filler A', reserved: false, releasedAt: '2024-01-01', prices: { eur: '100.00' } },
    { name: 'Casual Filler B', reserved: false, releasedAt: '2024-01-01', prices: { eur: '30.00' } },
    { name: 'Casual Filler C', reserved: false, releasedAt: '2024-01-01', prices: { eur: '10.00' } },
  ];
  const cedhCards = [
    { name: 'Wheel of Fortune', reserved: true, releasedAt: '1994-04-11', prices: { eur: '100.00' } }, // eff 120
    { name: 'Ancient Tomb', reserved: false, releasedAt: '1997-10-14', prices: { eur: '70.00' } }, // eff 84
    { name: 'Chrome Mox', reserved: false, releasedAt: '2020-08-07', prices: { eur: '75.00' } },
    { name: 'Force of Will', reserved: false, releasedAt: '2023-01-13', prices: { eur: '60.00' } },
    { name: 'Vampiric Tutor', reserved: false, releasedAt: '2023-01-13', prices: { eur: '38.00' } },
    { name: 'Orcish Bowmasters', reserved: false, releasedAt: '2023-06-23', prices: { eur: '32.00' } },
    { name: 'Flusterstorm', reserved: false, releasedAt: '2024-06-14', prices: { eur: '28.00' } },
    { name: 'Underworld Breach', reserved: false, releasedAt: '2020-01-24', prices: { eur: '16.00' } },
    { name: 'Lotus Petal', reserved: false, releasedAt: '1997-10-14', prices: { eur: '12.00' } }, // eff 14.4
    { name: 'Swan Song', reserved: false, releasedAt: '2023-08-04', prices: { eur: '9.50' } },
  ];
  const cedhNames = new Set(cedhCards.map((c) => c.name));

  for (const pct of [100, 85, 75]) {
    const res = buildCommanderExampleLists({
      cards: generalOnly,
      cedhCards,
      revenue: 240,
      players: 16,
      entryFee: 15,
      budgetPct: pct,
      includeReserved: false,
      currency: 'eur',
    });
    const cedhLists = res.lists.filter((l) => l.isCedh);
    assert.equal(cedhLists.length, 2);
    for (const list of cedhLists) {
      assert.ok(list.totalEffectiveCost <= res.targetBudget + 0.01);
      assert.equal(list.hasReserved, false);
      assert.ok(list.items.every((i) => cedhNames.has(i.card.name)));
      assert.ok(list.items.every((i) => !i.isReserved));
    }
  }

  const withRl = buildCommanderExampleLists({
    cards: generalOnly,
    cedhCards,
    revenue: 240,
    players: 16,
    entryFee: 15,
    budgetPct: 100,
    includeReserved: true,
    currency: 'eur',
  });
  const podFinal = withRl.lists.find((l) => l.id === 'cedh_pod_final');
  const top8 = withRl.lists.find((l) => l.id === 'cedh_top8_meta');
  assert.ok(podFinal && top8);
  assert.equal(podFinal.category, 'cedh');
  assert.equal(top8.category, 'cedh');
  assert.equal(podFinal.items[0].place, '1º');
  assert.equal(podFinal.items[1].place, '2º-4º');
  assert.equal(podFinal.items[1].totalQty, 3);
  assert.equal(podFinal.hasReserved, true);
  assert.equal(podFinal.items[0].effectiveUnit, 120);
  assert.equal(podFinal.items[0].surchargePct, 20);
  assert.ok(podFinal.totalEffectiveCost <= 240.01);
  assert.equal(top8.items[top8.items.length - 1].place, '5º-8º');
  assert.equal(top8.items[top8.items.length - 1].totalQty, 4);
  assert.ok(top8.totalEffectiveCost <= 240.01);
});

test('solveCreditTournamentEquilibrium matches 100% collected revenue and solves profit modes', () => {
  // Business example: 40 € desired profit, 0 € fixed cost, 40% store margin =>
  // revenue = 100 €, credit prizes = 100 € PVP, real store cost = 60 €, net profit = 40 €.
  const fixedEq = solveCreditTournamentEquilibrium({
    players: 10,
    basePlayers: 10,
    profitMode: 'fixed',
    targetProfit: 40,
    fixedBaseCost: 0,
    fixedActiveCost: 0,
    storeMarginPct: 40,
    entryRoundingStep: 0.5,
    voucherRoundingStep: 0,
    preset: 'top4',
  });
  assert.equal(fixedEq.feasible, true);
  assert.equal(fixedEq.entryFee, 10);
  assert.equal(fixedEq.actualRevenue, 100);
  assert.equal(fixedEq.poolFaceValue, 100);
  assert.equal(fixedEq.sim.allocatedFace, 100);
  assert.equal(fixedEq.sim.storeRealCost, 60);
  assert.equal(fixedEq.sim.storeNetProfit, 40);

  // Entry mode always distributes 100% of collected revenue
  const entryEq = solveCreditTournamentEquilibrium({
    players: 8,
    basePlayers: 8,
    profitMode: 'entry',
    fixedEntryFee: 15,
    storeMarginPct: 40,
    voucherRoundingStep: 0,
    preset: 'top4',
  });
  assert.equal(entryEq.actualRevenue, 120);
  assert.equal(entryEq.poolFaceValue, 120);
  assert.equal(entryEq.sim.allocatedFace, 120);

  // Percent mode with fixed cost solves closed-form equilibrium
  const pctEq = solveCreditTournamentEquilibrium({
    players: 10,
    basePlayers: 10,
    profitMode: 'percent',
    targetProfitPct: 25,
    fixedBaseCost: 20,
    fixedActiveCost: 20,
    storeMarginPct: 40,
    entryRoundingStep: 0,
    voucherRoundingStep: 0,
    preset: 'top4',
  });
  assert.equal(pctEq.feasible, true);
  assert.equal(pctEq.actualRevenue, 100);
  assert.equal(pctEq.poolFaceValue, 100);
  assert.equal(pctEq.sim.storeRealCost, 60);
  assert.equal(pctEq.sim.storeNetProfit, 20); // 100 - (60 + 20) = 20 = 25% of 80 total cost

  // Zero store margin cannot produce positive profit when giving 100% revenue in credit
  const zeroEq = solveCreditTournamentEquilibrium({
    players: 10,
    profitMode: 'fixed',
    targetProfit: 30,
    storeMarginPct: 0,
  });
  assert.equal(zeroEq.feasible, false);
  assert.equal(zeroEq.reason, 'zero_store_margin');

  // Margin exceeding cap in percent mode reports infeasible
  const overEq = solveCreditTournamentEquilibrium({
    players: 10,
    profitMode: 'percent',
    targetProfitPct: 80,
    fixedBaseCost: 20,
    storeMarginPct: 40,
  });
  assert.equal(overEq.feasible, false);
  assert.equal(overEq.reason, 'margin_exceeds_cap');
});

test('calcTournament respects lockedEntryFee to preserve exact credit equilibrium', () => {
  const res = calcTournament({
    players: 16,
    basePlayers: 16,
    profitMode: 'fixed',
    targetProfit: 48,
    lockedEntryFee: 8,
    lockedRawEntryFee: 7.5,
    prizes: [
      { id: 'v1', kind: 'voucher', place: '1º', qty: 1, faceValue: 56, storeMarginPct: 40 },
      { id: 'v2', kind: 'voucher', place: '2º', qty: 1, faceValue: 32, storeMarginPct: 40 },
      { id: 'v3', kind: 'voucher', place: '3º-4º', qty: 1, faceValue: 18, storeMarginPct: 40 },
    ],
  });
  assert.equal(res.entryFee, 8);
  assert.equal(res.rawEntryFee, 7.5);
  assert.equal(res.actualRevenue, 128);
});

test('salt-scores sorts known salty cards descending and preserves EDHREC order for others', () => {
  const map = buildSaltMap();
  assert.equal(getCardSaltScore('Stasis', map), 3.05);
  assert.equal(getCardSaltScore('Rhystic Study', map), 2.82);
  assert.equal(getCardSaltScore('Totally Unknown Card', map), null);
  const input = [
    { name: 'Sol Ring' },
    { name: 'Rhystic Study' },
    { name: 'Arcane Signet' },
    { name: 'Stasis' },
    { name: 'Armageddon' },
  ];
  const sorted = sortCardsBySalt(input, map).map((c) => c.name);
  assert.deepEqual(sorted, ['Stasis', 'Armageddon', 'Rhystic Study', 'Sol Ring', 'Arcane Signet']);
});

test('R1: calcPrizeMarginContribution validates, clamps negative to 0 and >=100 to 99', () => {
  assert.equal(MAX_PRIZE_MARGIN_PCT, 99);

  const m0 = calcPrizeMarginContribution(40, 0);
  assert.deepEqual(m0, {
    cost: 40,
    marginPct: 0,
    safeMarginPct: 0,
    marginClamped: false,
    contribution: 40,
  });

  const m20 = calcPrizeMarginContribution(40, 20);
  assert.equal(m20.safeMarginPct, 20);
  assert.equal(m20.marginClamped, false);
  assert.equal(m20.contribution, 50);

  const mNeg = calcPrizeMarginContribution(30, -15);
  assert.equal(mNeg.safeMarginPct, 0);
  assert.equal(mNeg.marginClamped, false);
  assert.equal(mNeg.contribution, 30);

  const m99 = calcPrizeMarginContribution(10, 99);
  assert.equal(m99.safeMarginPct, 99);
  assert.equal(m99.marginClamped, false);
  assert.equal(m99.contribution, 1000);

  for (const raw of [100, 125]) {
    const clamped = calcPrizeMarginContribution(10, raw);
    assert.equal(clamped.safeMarginPct, 99);
    assert.equal(clamped.marginClamped, true);
    assert.equal(clamped.contribution, 1000);
  }
});

test('R1: calcTournament & buildTournamentRecord compute fixed-prizes mode with independent margins and rounding', () => {
  // Prize 1: cost 40, margin 20% => 50
  // Prize 2: voucher face 25, storeMarginPct 40% => cost 15, margin 50% => 30
  // Prize 3: sealed cost 10 * qty 2 = 20, margin 100% clamped to 99% => 2000; test normal + clamped cases
  const prizes = [
    { id: 'c1', kind: 'card', name: 'Card A', qty: 1, place: '1º', prices: { eur: '40.00' }, marginPct: 20 },
    { id: 'v1', kind: 'voucher', name: 'Vale 25', qty: 1, place: '2º', faceValue: 25, storeMarginPct: 40, marginPct: 50 },
    { id: 's1', kind: 'sealed', name: 'Pack', qty: 2, place: '3º-4º', manualCost: 5, marketValue: 6, marginPct: -10 },
  ];
  // Prize 3 totalQty = 2 * 2 = 4, cost = 20, margin = 0% => 20
  // Sum contributions = 50 + 30 + 20 = 100; + extraCosts 12 = 112; / 10 players = 11.2 -> roundUpToStep(0.5) = 11.5
  const res = calcTournament({
    players: 10,
    currency: 'eur',
    profitMode: 'fixed-prizes',
    extraCosts: 12,
    roundingStep: 0.5,
    prizes,
  });

  assert.equal(res.profitMode, 'fixed-prizes');
  assert.equal(res.prizeTotal, 75); // 40 + 15 + 20
  assert.equal(res.totalCost, 87); // 75 + 12
  assert.equal(res.requiredRevenue, 112);
  assert.equal(res.rawEntryFee, 11.2);
  assert.equal(res.entryFee, 11.5);
  assert.equal(res.actualRevenue, 115);
  assert.equal(res.actualProfit, 28);
  assert.equal(res.prizeItems[0].prizeContribution, 50);
  assert.equal(res.prizeItems[1].unitPrice, 15);
  assert.equal(res.prizeItems[1].prizeContribution, 30);
  assert.equal(res.prizeItems[2].marginPct, 0);
  assert.equal(res.prizeItems[2].prizeContribution, 20);

  // Clamped >=100% margin inside calcTournament + camelCase normalization
  const clampedRes = calcTournament({
    players: 8,
    profitMode: 'fixedPrizes',
    extraCosts: 0,
    roundingStep: 1,
    prizes: [{ id: 'x', kind: 'custom', name: 'X', qty: 1, place: '1º', manualPrice: 8, marginPct: 100 }],
  });
  assert.equal(clampedRes.profitMode, 'fixed-prizes');
  assert.equal(clampedRes.prizeItems[0].marginPct, 99);
  assert.equal(clampedRes.prizeItems[0].marginClamped, true);
  assert.equal(clampedRes.prizeItems[0].prizeContribution, 800);
  assert.equal(clampedRes.entryFee, 100);

  // buildTournamentRecord preserves fixed-prizes and keeps legacy percent compatibility
  const rec = buildTournamentRecord({
    format: 'commander',
    actualPlayers: 10,
    config: {
      currency: 'eur',
      profitMode: 'fixed-prizes',
      extraCosts: 12,
      roundingStep: 0.5,
      prizes,
    },
  });
  assert.equal(rec.config.profitMode, 'fixed-prizes');
  assert.equal(rec.metrics.entryFee, 11.5);
  assert.equal(rec.metrics.netProfit, 28);
});

test('R2: copyTierPrizes copies from Base into first tier and chains to next tier with deep isolation', () => {
  const basePrizes = [
    {
      id: 'b1',
      kind: 'card',
      name: 'Rhystic Study',
      qty: 1,
      place: '1º',
      minPlayers: 0,
      fromSimulator: true,
      fromExampleList: true,
      prices: { eur: '35.00', usd: '38.00' },
    },
    {
      id: 'b2',
      kind: 'voucher',
      name: 'Vale 10€',
      qty: 1,
      place: '2º',
      minPlayers: 0,
      faceValue: 10,
      storeMarginPct: 40,
      fromSimulator: true,
    },
  ];

  // Base (0) -> first conditional tier (16)
  let seq = 0;
  const after16 = copyTierPrizes(basePrizes, 16, {
    tierTargets: [16, 32],
    idFactory: () => `copy-${++seq}`,
  });
  assert.equal(after16.length, 4);
  const t16Items = after16.filter((p) => p.minPlayers === 16);
  assert.equal(t16Items.length, 2);
  assert.notEqual(t16Items[0].id, basePrizes[0].id);
  assert.notEqual(t16Items[1].id, basePrizes[1].id);
  assert.equal(t16Items[0].fromSimulator, false);
  assert.equal(t16Items[0].fromExampleList, false);
  assert.equal(t16Items[1].fromSimulator, false);
  assert.equal(t16Items[1].fromExampleList, false);

  // Mutating copied item and its nested prices does not affect Base
  t16Items[0].qty = 3;
  t16Items[0].prices.eur = '99.00';
  assert.equal(basePrizes[0].qty, 1);
  assert.equal(basePrizes[0].prices.eur, '35.00');

  // Tier 16 -> Tier 32 copies Tier 16 (not Base)
  const after32 = copyTierPrizes(after16, 32, {
    tierTargets: [16, 32],
    idFactory: () => 'copy-1', // intentional collision to verify uniqueness guard
  });
  assert.equal(after32.length, 6);
  const t32Items = after32.filter((p) => p.minPlayers === 32);
  assert.equal(t32Items.length, 2);
  assert.equal(t32Items[0].qty, 3);
  assert.equal(t32Items[0].prices.eur, '99.00');

  const allIds = after32.map((p) => p.id);
  assert.equal(new Set(allIds).size, allIds.length);
});

test('R3: Participación scales getPlaceMultiplier, calcTournament, calcCostAtPlayers, and calcPayouts across all players', () => {
  assert.equal(getPlaceMultiplier('Participación'), 1);
  assert.equal(getPlaceMultiplier('Participación', 12), 12);
  assert.equal(getPlaceMultiplier('Todos', 16), 16);
  assert.equal(getPlaceMultiplier('Participación', 0), 0);

  const res = calcTournament({
    basePlayers: 8,
    players: 12,
    currency: 'eur',
    profitMode: 'fixed-prizes',
    extraCosts: 4,
    roundingStep: 0.5,
    tierTargets: [16],
    prizes: [
      { id: 'p1', kind: 'card', name: 'Top Card', qty: 1, place: '1º', prices: { eur: '20.00' }, marginPct: 0 },
      { id: 'part', kind: 'sealed', name: 'Sobre Promo', qty: 1, place: 'Participación', manualCost: 3, marketValue: 5, marginPct: 0 },
      { id: 't16part', kind: 'custom', name: 'Token Tier', qty: 1, minPlayers: 16, place: 'Participación', manualPrice: 1, marketValue: 2 },
    ],
  });

  // Active at 12 players: Top Card (20) + Sobre Promo (12 * 3 = 36) = 56 cost; Market = 20 + 12 * 5 = 80
  const partItem = res.prizeItems.find((i) => i.id === 'part');
  assert.equal(partItem.placeMultiplier, 12);
  assert.equal(partItem.totalQty, 12);
  assert.equal(partItem.lineTotal, 36);
  assert.equal(partItem.marketLineTotal, 60);
  assert.equal(res.prizeTotal, 56);
  assert.equal(res.prizeMarketTotal, 80);

  // Base at 8 players: Top Card (20) + Sobre Promo (8 * 3 = 24) = 44; + 4 extra = 48; / 8 = 6
  assert.equal(res.basePrizeTotal, 44);
  assert.equal(res.entryFee, 6);

  // Tier scenario at 16 players replaces Base with Tier 16 (Token Tier: 16 * 1 = 16)
  const s16 = res.tierScenarios[0];
  assert.equal(s16.addedItems, 16);
  assert.equal(s16.addedCost, 16);
  assert.equal(s16.prizeCost, 16);

  // calcCostAtPlayers scales Participación both with precomputed prizeItems and raw items
  assert.equal(calcCostAtPlayers(res.prizeItems, 4, 10), 20 + 30 + 4);
  assert.equal(calcCostAtPlayers(res.prizeItems, 4, 16), 16 + 4);
  assert.equal(
    calcCostAtPlayers(
      [
        { kind: 'sealed', place: 'Participación', qty: 2, manualCost: 2.5 },
        { kind: 'card', place: '1º', qty: 1, prices: { eur: '10' } },
      ],
      5,
      8
    ),
    8 * 2 * 2.5 + 10 + 5
  );

  // Payouts: 1st receives 20 + 5 = 25; positions 2..12 receive 5 each
  assert.equal(res.payouts.positions[0].value, 25);
  assert.equal(res.payouts.positions[1].value, 5);
  assert.equal(res.payouts.positions[11].value, 5);
  assert.equal(res.payouts.paidPlayers, 12);
  assert.equal(res.payouts.feelGoodPct, 100);

  // Raw calcPayouts without precomputed lineTotal
  const rawPayout = calcPayouts(
    [
      { place: '1º', marketUnit: 15, qty: 1 },
      { place: 'Participación', marketUnit: 4, qty: 1 },
    ],
    4,
    5
  );
  assert.deepEqual(
    rawPayout.positions.map((p) => p.value),
    [19, 4, 4, 4]
  );
});

test('R4: calcCreditPotAvailable, calcVoucherDistribution & solveCreditTournamentEquilibrium subtract non-voucher PVP and clamp at 0', () => {
  // Pot = 200 * 80% = 160; non-voucher prizes = 45 + 15 = 60 (voucher ignored, inactive tier ignored) => available = 100
  const pot = calcCreditPotAvailable({
    revenue: 200,
    distributePct: 80,
    players: 16,
    currency: 'eur',
    prizes: [
      { id: 'c1', kind: 'card', place: '1º', qty: 1, minPlayers: 0, prices: { eur: '45.00' }, manualPrice: 30 },
      { id: 's1', kind: 'sealed', place: '2º', qty: 3, minPlayers: 0, manualCost: 3, marketValue: 5 },
      { id: 'v1', kind: 'voucher', place: '3º-4º', qty: 1, minPlayers: 0, faceValue: 20 },
      { id: 't32', kind: 'card', place: '1º', qty: 1, minPlayers: 32, prices: { eur: '99.00' } },
    ],
  });
  assert.equal(pot.grossPoolFace, 160);
  assert.equal(pot.nonVoucherMarketTotal, 60);
  assert.equal(pot.availablePoolFace, 100);
  assert.equal(pot.isPoolExhausted, false);
  assert.equal(pot.poolExcess, 0);

  // Exhausted / exceeded pot clamps at 0 and flags isPoolExhausted & poolExcess
  const exhausted = calcCreditPotAvailable({
    revenue: 100,
    distributePct: 80,
    nonVoucherMarketTotal: 95,
  });
  assert.equal(exhausted.grossPoolFace, 80);
  assert.equal(exhausted.availablePoolFace, 0);
  assert.equal(exhausted.isPoolExhausted, true);
  assert.equal(exhausted.poolExcess, 15);

  const exactTie = calcCreditPotAvailable({
    revenue: 100,
    distributePct: 100,
    nonVoucherMarketTotal: 100,
  });
  assert.equal(exactTie.availablePoolFace, 0);
  assert.equal(exactTie.isPoolExhausted, true);
  assert.equal(exactTie.poolExcess, 0);

  // calcVoucherDistribution uses available pot after non-voucher PVP
  const dist = calcVoucherDistribution({
    revenue: 200,
    players: 16,
    entryFee: 12.5,
    distributePct: 80,
    nonVoucherMarketTotal: 60,
    storeMarginPct: 40,
    preset: 'top4',
    roundingStep: 1,
  });
  assert.equal(dist.grossPoolFace, 160);
  assert.equal(dist.nonVoucherMarketTotal, 60);
  assert.equal(dist.poolFaceValue, 100);
  assert.equal(dist.isPoolExhausted, false);
  assert.ok(dist.allocatedFace <= 100);

  // solveCreditTournamentEquilibrium in fixed-prizes mode preserves passed fixedEntryFee
  const eqFixedPrizes = solveCreditTournamentEquilibrium({
    players: 10,
    basePlayers: 10,
    profitMode: 'fixed-prizes',
    fixedEntryFee: 14,
    distributePct: 80,
    nonVoucherMarketTotal: 50,
    storeMarginPct: 40,
    voucherRoundingStep: 0,
    preset: 'top4',
  });
  assert.equal(eqFixedPrizes.entryFee, 14);
  assert.equal(eqFixedPrizes.actualRevenue, 140);
  assert.equal(eqFixedPrizes.grossPoolFace, 112); // 140 * 80%
  assert.equal(eqFixedPrizes.poolFaceValue, 62); // 112 - 50
  assert.equal(eqFixedPrizes.sim.allocatedFace, 62);
  assert.equal(eqFixedPrizes.isPoolExhausted, false);

  // solveCreditTournamentEquilibrium in fixed mode with nonVoucherMarketTotal and distributePct
  const eqFixed = solveCreditTournamentEquilibrium({
    players: 10,
    basePlayers: 10,
    profitMode: 'fixed',
    targetProfit: 40,
    fixedBaseCost: 30,
    fixedActiveCost: 30,
    distributePct: 80,
    nonVoucherMarketTotal: 50,
    storeMarginPct: 40,
    entryRoundingStep: 0,
    voucherRoundingStep: 0,
    preset: 'top4',
  });
  assert.equal(eqFixed.feasible, true);
  // Check closed-form profit identity: rev - (poolFaceValue * (1 - 0.4) + fixedActiveCost) ~= targetProfit
  assert.ok(Math.abs(eqFixed.sim.storeNetProfit - 40) < 0.05);
});

test('R5 & UI contracts: modes, no forbidden strings/inputs, themes, guest gating & simulator controls', () => {
  const readPublic = (name) =>
    fs.readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');

  const html = readPublic('index.html');
  const appJs = readPublic('app.js');
  const tutorialJs = readPublic('tutorial-player.js');
  const stylesCss = readPublic('styles.css');

  // Mode bar has Entrada fija, Beneficio fijo, Premios fijos and no % Margen / percent mode button
  assert.match(html, /data-mode="entry"[^>]*>Entrada fija</);
  assert.match(html, /data-mode="fixed"[^>]*>Beneficio fijo</);
  assert.match(html, /data-mode="fixed-prizes"[^>]*>Premios fijos</);
  assert.equal(/data-mode="percent"/.test(html), false);

  // Zero "% Margen" or "eldar" or <input type="date"> across public UI files
  for (const [name, content] of [
    ['index.html', html],
    ['app.js', appJs],
    ['tutorial-player.js', tutorialJs],
    ['styles.css', stylesCss],
  ]) {
    assert.equal(/% margen/i.test(content), false, `Forbidden "% Margen" found in public/${name}`);
    assert.equal(/eldar/i.test(content), false, `Forbidden "eldar" found in public/${name}`);
    assert.equal(/<input[^>]*type=["']date["']/i.test(content), false, `Forbidden type="date" in public/${name}`);
  }

  // Simulator distribute % input, copy prev tier button, guest auth gating, legacy migration & themes
  assert.match(html, /id="vsim-dist-pct"/);
  assert.match(appJs, /btn-copy-prev-tier/);
  assert.match(appJs, /Copiar tramo anterior/);
  assert.match(appJs, /function applyAuthModeUI\(\)/);
  assert.match(appJs, /function syncGuestComposerTabs\(\)/);
  assert.match(appJs, /mode === 'percent'[\s\S]*return 'fixed-prizes'/);
  assert.match(tutorialJs, /Premios fijos/);
  assert.match(stylesCss, /Chaos/);
  assert.match(stylesCss, /:root\[data-theme="space-marines"\]/);

  // Multi-format, limited material costs, Ligas Beta & TopCut branding
  assert.match(html, /id="select-format"/);
  assert.match(html, /id="select-event-type"/);
  assert.match(html, /id="limited-cost-section"/);
  assert.match(html, /id="view-leagues-beta"/);
  assert.match(html, /data-view="leagues-beta"/);
  assert.match(html, /TopCut/);
  assert.equal(/Commander Calc/i.test(html), false, 'Old brand "Commander Calc" should be replaced by TopCut');

  // Gate 2 UI contracts: effectivePlayers in buildCreditPrizeItems, fixed-prizes cleanup, static vouchers
  const buildCreditCalls = appJs.match(/buildCreditPrizeItems\([\s\S]*?\)/g) || [];
  assert.ok(buildCreditCalls.length >= 2, 'Expected buildCreditPrizeItems calls in syncCreditAutoPrizes and btnApplyVouchers');
  for (const call of buildCreditCalls) {
    assert.match(call, /,\s*effectivePlayers\s*\)/, `Expected effectivePlayers passed in: ${call}`);
  }

  assert.match(
    appJs,
    /function syncCreditAutoPrizes\(\)[\s\S]*?if\s*\(\s*state\.profitMode\s*===\s*'fixed-prizes'\s*\)\s*\{[\s\S]*?creditAutoApplied\s*=\s*false;[\s\S]*?state\.prizes\s*=\s*state\.prizes\.filter\(\(p\)\s*=>\s*!p\.fromSimulator\);/
  );
  assert.match(
    appJs,
    /els\.btnApplyVouchers\.addEventListener\(\s*'click'[\s\S]*?if\s*\(\s*state\.profitMode\s*===\s*'fixed-prizes'\s*\)\s*\{[\s\S]*?creditAutoApplied\s*=\s*false;[\s\S]*?state\.prizes\s*=\s*state\.prizes\.filter\(\(p\)\s*=>\s*!p\.fromSimulator\);[\s\S]*?buildCreditPrizeItems\([\s\S]*?effectivePlayers[\s\S]*?\)\.map\([\s\S]*?fromSimulator:\s*false[\s\S]*?state\.prizes\s*=\s*\[\.\.\.state\.prizes,\s*\.\.\.staticItems\]/
  );
});

test('Gate 2: buildCreditPrizeItems keeps qty=1 for Participación/Todos and avoids N^2 in calcTournament', () => {
  const N = 12;
  const perPlayerFace = 5;
  const storeMarginPct = 40; // unit cost = 3, market = 5

  for (const place of ['Participación', 'Todos']) {
    const rows = [{ place, recipients: N, perPlayerFace }];

    for (const suppliedPlayers of [N, undefined]) {
      const items = buildCreditPrizeItems(rows, storeMarginPct, 'eur', suppliedPlayers);
      assert.equal(items.length, 1);
      assert.equal(items[0].qty, 1, `${place} with players=${suppliedPlayers} must emit qty === 1`);
      assert.equal(items[0].place, place);
      assert.equal(items[0].faceValue, perPlayerFace);
      assert.equal(items[0].fromSimulator, true);

      const tour = calcTournament({
        players: N,
        currency: 'eur',
        profitMode: 'entry',
        fixedEntryFee: 10,
        prizes: items,
      });
      assert.equal(tour.prizeItems[0].placeMultiplier, N);
      assert.equal(tour.prizeItems[0].totalQty, N, `${place} totalQty must be N (not N^2)`);
      assert.equal(tour.prizeTotal, 36);
      assert.equal(tour.prizeMarketTotal, 60);
    }
  }
});

test('TOURNAMENT_FORMATS & getFormatMeta expose Commander, 1v1 constructed, and 3 limited formats', () => {
  assert.equal(TOURNAMENT_FORMATS.commander.matchMode, 'pod4');
  assert.equal(TOURNAMENT_FORMATS.commander.hasReservedList, true);
  assert.equal(TOURNAMENT_FORMATS.modern.matchMode, '1v1');
  assert.equal(TOURNAMENT_FORMATS.modern.hasReservedList, false);
  assert.equal(TOURNAMENT_FORMATS.pauper.minStaplePrice, 0.5);
  assert.equal(TOURNAMENT_FORMATS.legacy.hasReservedList, true);

  for (const id of ['draft', 'sealed', 'prerelease']) {
    const meta = getFormatMeta(id);
    assert.equal(meta.isLimited, true);
    assert.equal(meta.matchMode, '1v1');
    assert.equal(meta.hasReservedList, false);
    assert.ok(meta.limitedDefaults.unitsPerPlayer > 0);
    assert.ok(meta.limitedDefaults.unitCost > 0);
  }
  assert.equal(getFormatMeta('unknown-format').id, 'commander');
});

test('calcMatchStructure handles Commander pods and 1v1 Swiss tables, byes, rounds & cut', () => {
  const pod16 = calcMatchStructure(16, 'commander');
  assert.equal(pod16.matchMode, 'pod4');
  assert.equal(pod16.tables, 4);
  assert.equal(pod16.remainder, 0);
  assert.equal(pod16.byes, 0);
  assert.equal(pod16.recommendedCut, 'Top 4');

  const pod14 = calcMatchStructure(14, 'commander');
  assert.equal(pod14.tables, 4);
  assert.equal(pod14.fullTables, 3);
  assert.equal(pod14.remainder, 2);

  const s8 = calcMatchStructure(8, 'modern');
  assert.equal(s8.matchMode, '1v1');
  assert.equal(s8.tables, 4);
  assert.equal(s8.byes, 0);
  assert.equal(s8.recommendedRounds, 3);
  assert.equal(s8.recommendedCut, null);

  const s9 = calcMatchStructure(9, 'standard');
  assert.equal(s9.tables, 4);
  assert.equal(s9.byes, 1);
  assert.equal(s9.recommendedRounds, 4);
  assert.equal(s9.recommendedCut, 'Top 4');

  const s17 = calcMatchStructure(17, 'pioneer');
  assert.equal(s17.tables, 8);
  assert.equal(s17.byes, 1);
  assert.equal(s17.recommendedRounds, 5);
  assert.equal(s17.recommendedCut, 'Top 8');
});

test('Limited formats account for per-player material cost in calcTournament, break-even, tiers & record', () => {
  const draft = calcTournament({
    format: 'draft',
    players: 8,
    currency: 'eur',
    profitMode: 'entry',
    fixedEntryFee: 15,
    extraCosts: 10,
    limitedUnitsPerPlayer: 3,
    limitedUnitCost: 3.5,
    limitedExtraPerPlayer: 0.5,
    prizes: [{ kind: 'sealed', place: '1º', qty: 2, manualCost: 3.5, marketValue: 5.5 }],
  });
  assert.equal(draft.isLimited, true);
  assert.equal(draft.limitedMaterialPerPlayer, 11);
  assert.equal(draft.limitedMaterialTotal, 88);
  assert.equal(draft.prizeTotal, 7);
  assert.equal(draft.totalCost, 105);
  assert.equal(draft.actualRevenue, 120);
  assert.equal(draft.actualProfit, 15);
  // nonMaterialCost = 17, netPerPlayer = 15 - 11 = 4 -> ceil(17 / 4) = 5
  assert.equal(draft.breakEvenPlayers, 5);
  assert.equal(calcCostAtPlayers(draft.prizeItems, 10, 12, 11), 7 + 10 + 132);

  // Impossible break-even when entry fee <= material per player
  const underwater = calcTournament({
    format: 'prerelease',
    players: 16,
    profitMode: 'entry',
    fixedEntryFee: 20,
    limitedUnitsPerPlayer: 1,
    limitedUnitCost: 22,
  });
  assert.equal(underwater.breakEvenPlayers, null);

  // Constructed ignores limited inputs
  const modern = calcTournament({
    format: 'modern',
    players: 16,
    profitMode: 'entry',
    fixedEntryFee: 10,
    limitedUnitsPerPlayer: 3,
    limitedUnitCost: 10,
  });
  assert.equal(modern.isLimited, false);
  assert.equal(modern.limitedMaterialPerPlayer, 0);
  assert.equal(modern.limitedMaterialTotal, 0);

  // Custom prize manualCost/marketValue never falls back to 0 and tierImpact measures attendance lift
  const customUnit = calcPrizeUnitPrice({ kind: 'custom', manualCost: 8.5, marketValue: 12.37 }, 'eur');
  assert.equal(customUnit.unitPrice, 8.5);
  assert.equal(customUnit.marketPrice, 12.37);

  const recWithTiers = buildTournamentRecord({
    name: 'Con tramos',
    playedAt: '2026-05-01',
    format: 'modern',
    plannedPlayers: 12,
    actualPlayers: 20,
    config: {
      currency: 'eur',
      profitMode: 'entry',
      fixedEntryFee: 10,
      prizes: [
        { id: 'b', kind: 'custom', name: 'Base', qty: 1, minPlayers: 0, manualCost: 40, marketValue: 60 },
        { id: 't16', kind: 'custom', name: 'Tramo 16', qty: 1, minPlayers: 16, manualCost: 80, marketValue: 120 },
      ],
    },
  });
  assert.equal(recWithTiers.metrics.prizeCost, 80);
  assert.equal(recWithTiers.metrics.hasTiers, true);
  assert.equal(recWithTiers.metrics.activeTierCutoff, 16);

  const recNoTiers = buildTournamentRecord({
    name: 'Sin tramos',
    playedAt: '2026-05-02',
    format: 'modern',
    plannedPlayers: 12,
    actualPlayers: 12,
    config: {
      currency: 'eur',
      profitMode: 'entry',
      fixedEntryFee: 10,
      prizes: [{ id: 'b', kind: 'custom', name: 'Base', qty: 1, manualCost: 40, marketValue: 60 }],
    },
  });
  const ins = calcTemporalInsights([recWithTiers, recNoTiers], 'eur');
  assert.equal(ins.tierImpact.withTiersCount, 1);
  assert.equal(ins.tierImpact.withoutTiersCount, 1);
  assert.equal(ins.tierImpact.reachedTierCount, 1);
  assert.equal(ins.tierImpact.liftPlayers, 8);

  // Record preserves limited config & metrics
  const rec = buildTournamentRecord({
    name: 'FNM Draft',
    format: 'draft',
    eventType: 'fnm',
    plannedPlayers: 8,
    actualPlayers: 8,
    config: {
      currency: 'eur',
      profitMode: 'entry',
      fixedEntryFee: 15,
      limitedUnitsPerPlayer: 3,
      limitedUnitCost: 3.5,
      limitedExtraPerPlayer: 0,
      prizes: [],
    },
  });
  assert.equal(rec.config.limitedUnitsPerPlayer, 3);
  assert.equal(rec.metrics.limitedMaterialPerPlayer, 10.5);
  assert.equal(rec.metrics.limitedMaterialCost, 84);
});

test('calcVoucherDistribution supports 1v1 Swiss presets', () => {
  const rcq = calcVoucherDistribution({
    revenue: 320,
    players: 32,
    entryFee: 10,
    distributePct: 100,
    storeMarginPct: 40,
    preset: 'swiss_top8_rcq',
    roundingStep: 0,
  });
  assert.equal(rcq.rows.length, 4);
  assert.equal(rcq.rows[0].sharePct, 35);
  assert.equal(rcq.rows[3].place, '5º-8º');

  const top16 = calcVoucherDistribution({
    revenue: 640,
    players: 32,
    entryFee: 20,
    distributePct: 100,
    storeMarginPct: 40,
    preset: 'swiss_top16',
    roundingStep: 0,
  });
  assert.equal(top16.rows.length, 5);
  assert.equal(top16.rows[4].place, '9º-16º');

  const pod = calcVoucherDistribution({
    revenue: 160,
    players: 16,
    entryFee: 10,
    distributePct: 100,
    storeMarginPct: 40,
    preset: 'swiss_podium',
    roundingStep: 0,
  });
  assert.equal(pod.rows.length, 3);
  assert.equal(pod.rows[0].sharePct, 50);
});

test('calcSwiss1v1Distribution computes matches, draws, overflow, material cost & record matrix', () => {
  const res = calcSwiss1v1Distribution({
    players: 17,
    entryFee: 15,
    rounds: 4,
    winPrize: 3,
    drawRatePct: 10,
    distributePct: 100,
    storeMarginPct: 20,
    extraCosts: 5,
    limitedMaterialPerPlayer: 2,
    topPreset: 'swiss_top8',
    roundingStep: 1,
  });
  assert.equal(res.matchesPerRound, 8);
  assert.equal(res.byesPerRound, 1);
  assert.equal(res.totalMatches, 32);
  assert.equal(res.decidedMatches, 29);
  assert.equal(res.bountyPool, 87);
  assert.equal(res.bountyOverflow, 0);
  assert.equal(res.grossRevenue, 255);
  assert.equal(res.positionPool, 168);
  assert.equal(res.limitedMaterialTotal, 34);
  assert.equal(res.recordMatrix.length, 5);
  assert.equal(res.recordMatrix[0].record, '0-4');
  assert.equal(res.recordMatrix[4].record, '4-0');
});

test('buildFormatExampleLists produces 1v1 lists without RL for Modern and keeps Commander alias', () => {
  const sample = [
    { id: '1', name: 'Thoughtseize', releasedAt: '2020-08-07', reserved: false, prices: { eur: '15' } },
    { id: '2', name: 'Fatal Push', releasedAt: '2020-08-07', reserved: false, prices: { eur: '3' } },
    { id: '3', name: 'Ragavan', releasedAt: '2021-06-18', reserved: false, prices: { eur: '35' } },
    { id: '4', name: 'Force of Negation', releasedAt: '2022-07-08', reserved: false, prices: { eur: '42' } },
    { id: '5', name: 'Black Lotus', releasedAt: '1993-08-05', reserved: true, prices: { eur: '50' } },
  ];
  const mod = buildFormatExampleLists({
    format: 'modern',
    cards: sample,
    revenue: 240,
    players: 16,
    entryFee: 15,
    includeReserved: true,
    limitedMaterialTotal: 40,
  });
  assert.equal(mod.format, 'modern');
  assert.equal(mod.matchMode, '1v1');
  assert.equal(mod.includeReserved, false);
  assert.equal(mod.lists.length, 4);
  assert.ok(mod.lists.every((l) => l.items.every((i) => !i.isReserved)));

  const cmd = buildCommanderExampleLists({
    cards: sample,
    revenue: 240,
    players: 16,
    entryFee: 15,
    includeReserved: true,
  });
  assert.equal(cmd.lists.length, 5);
});

test('meta-staples parses MTGTop8 HTML, skips basics, resolves DFC front faces & sorts by metaPct', () => {
  const metaHtml = `
    <select id=meta_MO name=metagame_sel[MO]>
      <option value=44 >Last 2 Weeks</option>
      <option value=51 >Last 2 Months</option>
    </select>`;
  assert.equal(extractMtgTop8MetaId(metaHtml, 'MO'), '51');

  const cardsHtml = `
    <tr id=md1 class=hover_tr onclick="AffCard('1','10','','');">
      <td class=L14>Mishra&apos;s Bauble</td>
      <td class=L14 align=center>23.2 %</td>
      <td class=L14 align=center>4.0</td>
    </tr>
    <tr id=md2 class=hover_tr onclick="AffCard('2','20','','');">
      <td class=L14>Island</td>
      <td class=L14 align=center>50.0 %</td>
      <td class=L14 align=center>2.0</td>
    </tr>
    <tr id=md3 class=hover_tr onclick="AffCard('3','30','','');">
      <td class=L14>Sink into Stupor</td>
      <td class=L14 align=center>20.7 %</td>
      <td class=L14 align=center>1.6</td>
    </tr>
    <tr id=md4 class=hover_tr onclick="AffCard('4','40','','');">
      <td class=L14>Thoughtseize</td>
      <td class=L14 align=center>25.4 %</td>
      <td class=L14 align=center>3.8</td>
    </tr>`;
  const parsed = parseMtgTop8TopCardsHtml(cardsHtml);
  assert.deepEqual(parsed, [
    ['Thoughtseize', 25.4, 3.8],
    ["Mishra's Bauble", 23.2, 4],
    ['Sink into Stupor', 20.7, 1.6],
  ]);

  const map = buildMetaStaplesMap(parsed);
  assert.equal(getCardMetaInfo('Sink into Stupor // Soporific Springs', map)?.metaPct, 20.7);
  assert.deepEqual(getTopMetaNames(map, 2), ['Thoughtseize', "Mishra's Bauble"]);

  const sorted = sortCardsByMeta(
    [
      { name: 'Obscure Card' },
      { name: 'Sink into Stupor // Soporific Springs' },
      { name: 'Thoughtseize' },
    ],
    map
  );
  assert.deepEqual(
    sorted.map((c) => c.name),
    ['Thoughtseize', 'Sink into Stupor // Soporific Springs', 'Obscure Card']
  );
});

test('buildFormatExampleLists prioritizes higher MTGTop8 metaPct cards and exposes metaPct', () => {
  const metaMap = buildMetaStaplesMap([
    ['Ragavan, Nimble Pilferer', 45.0, 4.0],
    ['Thoughtseize', 35.0, 4.0],
  ]);
  const pool = [
    { id: '1', name: 'Random Rare A', releasedAt: '2022-01-01', reserved: false, prices: { eur: '35' } },
    { id: '2', name: 'Ragavan, Nimble Pilferer', releasedAt: '2021-06-18', reserved: false, prices: { eur: '35' } },
    { id: '3', name: 'Thoughtseize', releasedAt: '2020-08-07', reserved: false, prices: { eur: '15' } },
    { id: '4', name: 'Fatal Push', releasedAt: '2020-08-07', reserved: false, prices: { eur: '3' } },
  ];
  const out = buildFormatExampleLists({
    format: 'modern',
    cards: pool,
    metaMap,
    revenue: 160,
    players: 16,
    entryFee: 10,
    budgetPct: 100,
    variantSeed: 0,
  });
  const top4 = out.lists.find((l) => l.id === 'top4_classic');
  assert.ok(top4.items.some((i) => i.card.name === 'Ragavan, Nimble Pilferer' && i.metaPct === 45));
});
