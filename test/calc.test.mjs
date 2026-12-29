import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CEDH_TOP_STAPLE_NAMES,
  buildCommanderExampleLists,
  buildTournamentRecord,
  calcBreakEvenSeries,
  calcCedhDistribution,
  calcCostAtPlayers,
  calcExampleCardCost,
  calcPayouts,
  calcPrizeUnitPrice,
  calcProfitTargetAdvice,
  calcTemporalInsights,
  calcTournament,
  calcVoucherDistribution,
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

test('calcTournament applies minPlayers tier cutoffs and stepped calcCostAtPlayers', () => {
  const prizes = [
    { id: 'base', kind: 'card', name: 'Base', qty: 1, prices: { eur: '20' } },
    { id: 't16', kind: 'card', name: 'Cut 16', qty: 1, minPlayers: 16, prices: { eur: '50' } },
    { id: 't32', kind: 'card', name: 'Cut 32', qty: 1, minPlayers: 32, prices: { eur: '100' } },
  ];
  const r8 = calcTournament({ players: 8, currency: 'eur', profitMode: 'fixed', targetProfit: 20, extraCosts: 10, prizes });
  assert.equal(r8.prizeTotal, 20);
  assert.deepEqual(r8.tierCutoffs, [16, 32]);
  assert.equal(r8.tierScenarios.length, 2);
  assert.equal(r8.prizeItems[0].active, true);
  assert.equal(r8.prizeItems[1].active, false);
  assert.equal(r8.prizeItems[2].active, false);

  const r16 = calcTournament({ players: 16, currency: 'eur', profitMode: 'fixed', targetProfit: 20, extraCosts: 10, prizes });
  assert.equal(r16.prizeTotal, 70);
  assert.equal(r16.prizeItems[1].active, true);
  assert.equal(r16.prizeItems[2].active, false);

  const r32 = calcTournament({ players: 32, currency: 'eur', profitMode: 'fixed', targetProfit: 20, extraCosts: 10, prizes });
  assert.equal(r32.prizeTotal, 170);
  assert.equal(r32.prizeItems[2].active, true);

  assert.equal(calcCostAtPlayers(r8.prizeItems, 10, 8), 30);
  assert.equal(calcCostAtPlayers(r8.prizeItems, 10, 16), 80);
  assert.equal(calcCostAtPlayers(r8.prizeItems, 10, 32), 180);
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
    { id: 't32', kind: 'card', name: 'Tier 32 Prize', qty: 1, minPlayers: 32, prices: { eur: '140' } },
    { id: 't48', kind: 'card', name: 'Tier 48 Prize', qty: 1, minPlayers: 48, prices: { eur: '300' } },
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
  assert.equal(s32.addedCost, 140);
  assert.equal(s32.incrementalBalance, 20);
  assert.equal(s32.isCovered, true);

  const s48 = at16.tierScenarios[1];
  assert.equal(s48.prevPlayers, 32);
  assert.equal(s48.deltaPlayers, 16);
  assert.equal(s48.incrementalRevenue, 160);
  assert.equal(s48.addedCost, 300);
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
