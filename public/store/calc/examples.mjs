import {
  toNum,
  round2,
  getMarketPrice,
  getFormatMeta,
  getPlaceMultiplier,
} from "./primitives.mjs";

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
