import {
  CEDH_TOP_STAPLE_NAMES,
  TOURNAMENT_FORMATS,
  buildFormatExampleLists,
  buildCreditPrizeItems,
  calcCedhDistribution,
  calcExampleCardCost,
  calcMatchStructure,
  calcPrizeUnitPrice,
  calcSwiss1v1Distribution,
  calcTournament,
  calcVoucherDistribution,
  copyTierPrizes,
  formatMoney,
  getFormatMeta,
  getMarketPrice,
  getPlaceMultiplier,
  isOldOrReservedCard,
  solveCreditTournamentEquilibrium,
} from './calc.mjs';
import {
  buildSaltMap,
  getCardSaltScore,
  getTopSaltyNames,
  sortCardsBySalt,
} from './salt-scores.mjs';
import {
  MTGTOP8_FORMATS,
  META_STAPLES_SNAPSHOT,
  buildMetaStaplesMap,
  getCardMetaInfo,
  getTopMetaNames,
  sortCardsByMeta,
} from './meta-staples.mjs';
import {
  renderBreakEvenChart,
  renderFormatRanking,
  renderPayoutChart,
  renderPrizeMixChart,
  renderTimelineChart,
} from './charts.js';
import {
  API_BASE,
  addAccountMember,
  checkBackendHealth,
  clearLocalSessionCache,
  deleteHistoryItem,
  exportHistoryJson,
  fetchAccountMembers,
  fetchInsightsData,
  fetchProfile,
  fetchPublicConfig,
  fetchWorkspaces,
  getActiveWorkspaceUid,
  isCloudAuthRequired,
  listHistory,
  removeAccountMember,
  saveProfile,
  saveTournament,
  setActiveWorkspaceUid,
  setAuthTokenProvider,
  updateAccountMemberRole,
} from './storage.js';
import {
  formatAuthError,
  getCurrentUser,
  getIdToken,
  initFirebaseAuth,
  onAuthUserChanged,
  registerWithEmail,
  signInWithEmail,
  signInWithGoogle,
  signOutUser,
} from './auth.js';

import {
  ensureCardCached,
  getCachedObjectUrl,
  getImageUrl,
  listSavedCards,
  removeSavedCard,
  saveCard,
  updateSavedCardMeta,
} from './card-cache.js';

import { initCustomDatepickers } from './datepicker.js';
import { createTutorialPlayer } from './tutorial-player.js';

const STORAGE_KEY = 'mtg-commander-calc:v2';
const SCRYFALL_CACHE_TTL_MS = 10 * 60 * 1000;
const scryfallCache = new Map();

// Deterministic fallback staples when offline so Commander example lists always render.
const OFFLINE_COMMANDER_STAPLES = [
  { id: 'off-sol', name: 'Sol Ring', setCode: 'CMM', setName: 'Commander Masters', collectorNumber: '410', releasedAt: '2023-08-04', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '1.50', usd: '1.80' } },
  { id: 'off-swan', name: 'Swan Song', setCode: 'CMM', setName: 'Commander Masters', collectorNumber: '123', releasedAt: '2023-08-04', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '9.50', usd: '11.00' } },
  { id: 'off-remora', name: 'Mystic Remora', setCode: 'DMR', setName: 'Dominaria Remastered', collectorNumber: '59', releasedAt: '2023-01-13', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '7.00', usd: '8.50' } },
  { id: 'off-esper', name: 'Esper Sentinel', setCode: 'MH2', setName: 'Modern Horizons 2', collectorNumber: '12', releasedAt: '2021-06-18', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '18.00', usd: '21.00' } },
  { id: 'off-boseiju', name: 'Boseiju, Who Endures', setCode: 'NEO', setName: 'Kamigawa: Neon Dynasty', collectorNumber: '266', releasedAt: '2022-02-18', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '28.00', usd: '32.00' } },
  { id: 'off-fierce', name: 'Fierce Guardianship', setCode: 'CMM', setName: 'Commander Masters', collectorNumber: '94', releasedAt: '2023-08-04', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '34.00', usd: '39.00' } },
  { id: 'off-rhystic', name: 'Rhystic Study', setCode: 'WOT', setName: 'Enchanting Tales', collectorNumber: '25', releasedAt: '2023-09-08', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '38.00', usd: '43.00' } },
  { id: 'off-tithe', name: 'Smothering Tithe', setCode: 'WOT', setName: 'Enchanting Tales', collectorNumber: '13', releasedAt: '2023-09-08', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '35.00', usd: '40.00' } },
  { id: 'off-tutor', name: 'Demonic Tutor', setCode: 'CMM', setName: 'Commander Masters', collectorNumber: '150', releasedAt: '2023-08-04', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '42.00', usd: '46.00' } },
  { id: 'off-swat', name: 'Deflecting Swat', setCode: 'CMM', setName: 'Commander Masters', collectorNumber: '214', releasedAt: '2023-08-04', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '60.00', usd: '66.00' } },
  { id: 'off-rift', name: 'Cyclonic Rift', setCode: 'RVR', setName: 'Ravnica Remastered', collectorNumber: '40', releasedAt: '2024-01-12', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '30.00', usd: '34.00' } },
  { id: 'off-tomb', name: 'Ancient Tomb', setCode: 'TMP', setName: 'Tempest', collectorNumber: '315', releasedAt: '1997-10-14', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '95.00', usd: '105.00' } },
  { id: 'off-fetch1', name: 'Misty Rainforest', setCode: 'MH2', setName: 'Modern Horizons 2', collectorNumber: '250', releasedAt: '2021-06-18', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '24.00', usd: '27.00' } },
  { id: 'off-fetch2', name: 'Scalding Tarn', setCode: 'MH2', setName: 'Modern Horizons 2', collectorNumber: '254', releasedAt: '2021-06-18', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '26.00', usd: '29.00' } },
  { id: 'off-survival', name: 'Survival of the Fittest', setCode: 'EXO', setName: 'Exodus', collectorNumber: '129', releasedAt: '1998-06-15', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '180.00', usd: '210.00' } },
  { id: 'off-intuition', name: 'Intuition', setCode: 'TMP', setName: 'Tempest', collectorNumber: '70', releasedAt: '1997-10-14', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '140.00', usd: '160.00' } },
  { id: 'off-serra', name: "Serra's Sanctum", setCode: 'USG', setName: "Urza's Saga", collectorNumber: '325', releasedAt: '1998-10-12', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '165.00', usd: '190.00' } },
  { id: 'off-yawg', name: "Yawgmoth's Will", setCode: 'USG', setName: "Urza's Saga", collectorNumber: '171', releasedAt: '1998-10-12', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '150.00', usd: '175.00' } },
  { id: 'off-earthcraft', name: 'Earthcraft', setCode: 'TMP', setName: 'Tempest', collectorNumber: '222', releasedAt: '1997-10-14', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '95.00', usd: '110.00' } },
  { id: 'off-aluren', name: 'Aluren', setCode: 'TMP', setName: 'Tempest', collectorNumber: '213', releasedAt: '1997-10-14', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '48.00', usd: '56.00' } },
  { id: 'off-treachery', name: 'Treachery', setCode: 'UDS', setName: "Urza's Destiny", collectorNumber: '50', releasedAt: '1999-06-07', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '38.00', usd: '45.00' } },
  { id: 'off-palin', name: 'Palinchron', setCode: 'ULG', setName: "Urza's Legacy", collectorNumber: '38', releasedAt: '1999-02-15', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '28.00', usd: '34.00' } },
  // cEDH meta staples fallback (offline)
  { id: 'off-petal', name: 'Lotus Petal', setCode: 'TMP', setName: 'Tempest', collectorNumber: '294', releasedAt: '1997-10-14', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '15.00', usd: '18.00' } },
  { id: 'off-misstep', name: 'Mental Misstep', setCode: 'NPH', setName: 'New Phyrexia', collectorNumber: '38', releasedAt: '2011-05-13', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '5.50', usd: '7.00' } },
  { id: 'off-thoracle', name: "Thassa's Oracle", setCode: 'THB', setName: 'Theros Beyond Death', collectorNumber: '73', releasedAt: '2020-01-24', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '16.00', usd: '19.00' } },
  { id: 'off-breach', name: 'Underworld Breach', setCode: 'THB', setName: 'Theros Beyond Death', collectorNumber: '161', releasedAt: '2020-01-24', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '14.00', usd: '16.00' } },
  { id: 'off-silence', name: 'Silence', setCode: 'M14', setName: 'Magic 2014', collectorNumber: '35', releasedAt: '2013-07-19', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '8.50', usd: '10.00' } },
  { id: 'off-bowmasters', name: 'Orcish Bowmasters', setCode: 'LTR', setName: 'Tales of Middle-earth', collectorNumber: '103', releasedAt: '2023-06-23', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '32.00', usd: '38.00' } },
  { id: 'off-vtutor', name: 'Vampiric Tutor', setCode: 'DMR', setName: 'Dominaria Remastered', collectorNumber: '108', releasedAt: '2023-01-13', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '36.00', usd: '42.00' } },
  { id: 'off-fon', name: 'Force of Negation', setCode: '2X2', setName: 'Double Masters 2022', collectorNumber: '50', releasedAt: '2022-07-08', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '42.00', usd: '48.00' } },
  { id: 'off-fow', name: 'Force of Will', setCode: 'DMR', setName: 'Dominaria Remastered', collectorNumber: '50', releasedAt: '2023-01-13', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '58.00', usd: '66.00' } },
  { id: 'off-cmox', name: 'Chrome Mox', setCode: '2XM', setName: 'Double Masters', collectorNumber: '240', releasedAt: '2020-08-07', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '72.00', usd: '84.00' } },
  { id: 'off-moxopal', name: 'Mox Opal', setCode: '2XM', setName: 'Double Masters', collectorNumber: '275', releasedAt: '2020-08-07', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '78.00', usd: '92.00' } },
  { id: 'off-gdrake', name: 'Gilded Drake', setCode: 'USG', setName: "Urza's Saga", collectorNumber: '76', releasedAt: '1998-10-12', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '135.00', usd: '160.00' } },
  { id: 'off-wheel', name: 'Wheel of Fortune', setCode: '3ED', setName: 'Revised Edition', collectorNumber: '185', releasedAt: '1994-04-11', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '245.00', usd: '280.00' } },
  { id: 'off-monolith', name: 'Grim Monolith', setCode: 'ULG', setName: "Urza's Legacy", collectorNumber: '126', releasedAt: '1999-02-15', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '295.00', usd: '330.00' } },
];

const OFFLINE_1V1_STAPLES = [
  { id: 'off1-bolt', name: 'Lightning Bolt', setCode: 'CLB', setName: "Battle for Baldur's Gate", collectorNumber: '401', releasedAt: '2022-06-10', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '1.50', usd: '2.00' } },
  { id: 'off1-push', name: 'Fatal Push', setCode: '2XM', setName: 'Double Masters', collectorNumber: '93', releasedAt: '2020-08-07', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '2.50', usd: '3.00' } },
  { id: 'off1-thought', name: 'Thoughtseize', setCode: '2XM', setName: 'Double Masters', collectorNumber: '109', releasedAt: '2020-08-07', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '14.00', usd: '16.00' } },
  { id: 'off1-solitude', name: 'Solitude', setCode: 'MH2', setName: 'Modern Horizons 2', collectorNumber: '32', releasedAt: '2021-06-18', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '18.00', usd: '21.00' } },
  { id: 'off1-ragavan', name: 'Ragavan, Nimble Pilferer', setCode: 'MH2', setName: 'Modern Horizons 2', collectorNumber: '138', releasedAt: '2021-06-18', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '32.00', usd: '36.00' } },
  { id: 'off1-ring', name: 'The One Ring', setCode: 'LTR', setName: 'Tales of Middle-earth', collectorNumber: '246', releasedAt: '2023-06-23', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '58.00', usd: '65.00' } },
  { id: 'off1-sheoldred', name: 'Sheoldred, the Apocalypse', setCode: 'DMU', setName: 'Dominaria United', collectorNumber: '107', releasedAt: '2022-09-09', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '64.00', usd: '72.00' } },
  { id: 'off1-fon', name: 'Force of Negation', setCode: '2X2', setName: 'Double Masters 2022', collectorNumber: '50', releasedAt: '2022-07-08', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '42.00', usd: '48.00' } },
  { id: 'off1-boseiju', name: 'Boseiju, Who Endures', setCode: 'NEO', setName: 'Kamigawa: Neon Dynasty', collectorNumber: '266', releasedAt: '2022-02-18', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '28.00', usd: '32.00' } },
  { id: 'off1-tarn', name: 'Scalding Tarn', setCode: 'MH2', setName: 'Modern Horizons 2', collectorNumber: '254', releasedAt: '2021-06-18', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '26.00', usd: '29.00' } },
  { id: 'off1-snuff', name: 'Snuff Out', setCode: 'MMQ', setName: 'Mercadian Masques', collectorNumber: '162', releasedAt: '1999-10-04', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '8.50', usd: '10.00' } },
  { id: 'off1-bow', name: 'Orcish Bowmasters', setCode: 'LTR', setName: 'Tales of Middle-earth', collectorNumber: '103', releasedAt: '2023-06-23', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '32.00', usd: '38.00' } },
];

const defaultState = () => ({
  players: 16,
  currency: 'eur',
  profitMode: 'entry',
  targetProfit: 25,
  targetProfitPct: 25,
  fixedEntryFee: 15,
  extraCosts: 0,
  prizeBudget: 0,
  roundingStep: 1,
  format: 'commander',
  eventType: 'weekly',
  limitedUnitsPerPlayer: 3,
  limitedUnitCost: 3.4,
  limitedExtraPerPlayer: 0,
  stapleMin: 2,
  stapleMax: 0,
  tierTargets: [],
  prizes: [],
});

function migrateProfitMode(mode) {
  if (mode === 'percent' || mode === 'fixedPrizes' || mode === 'fixed-prizes') {
    return 'fixed-prizes';
  }
  if (mode === 'entry' || mode === 'fixed') return mode;
  return 'entry';
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    const fmt = String(parsed?.format || 'commander').toLowerCase();
    const safeFormat = TOURNAMENT_FORMATS[fmt] ? fmt : 'commander';
    const meta = getFormatMeta(safeFormat);
    return {
      ...defaultState(),
      ...parsed,
      profitMode: migrateProfitMode(parsed?.profitMode),
      format: safeFormat,
      eventType: String(parsed?.eventType || meta.defaultEventType || 'weekly'),
      limitedUnitsPerPlayer:
        Number.isFinite(Number(parsed?.limitedUnitsPerPlayer)) && Number(parsed.limitedUnitsPerPlayer) >= 0
          ? Number(parsed.limitedUnitsPerPlayer)
          : meta.limitedDefaults?.unitsPerPlayer ?? 3,
      limitedUnitCost:
        Number.isFinite(Number(parsed?.limitedUnitCost)) && Number(parsed.limitedUnitCost) >= 0
          ? Number(parsed.limitedUnitCost)
          : meta.limitedDefaults?.unitCost ?? 3.4,
      limitedExtraPerPlayer:
        Number.isFinite(Number(parsed?.limitedExtraPerPlayer)) && Number(parsed.limitedExtraPerPlayer) >= 0
          ? Number(parsed.limitedExtraPerPlayer)
          : 0,
      // Prizes and empty conditional panels are not restored between sessions.
      tierTargets: [],
      prizes: [],
    };
  } catch {
    return defaultState();
  }
}

let state = loadState();
let simulatedPlayers = null;
let searchResults = [];
let activeResultIdx = -1;
let selectedCard = null;
let currentCardPrints = [];
let searchTimer = null;
let searchAbort = null;
let activeAddTab = 'card';
let activeVsKind = 'voucher';
let activeView = 'landing';
let firebaseAuthEnabled = false;
let creditAutoApplied = false;
let lastCreditEq = null;
let vsimCollapsed = false;
let tiersSectionCollapsed = false;
let collapsedTierPanels = new Set();
const STAPLES_PAGE_SIZE = 24;
let staplesTimer = null;
let staplesAbort = null;
let staplesQueue = [];
let staplesShownCount = 0;
let staplesSeenNames = new Set();
let staplesRemotePage = 1;
let staplesRemoteHasMore = false;
let staplesTotalCards = 0;
let staplesReqSeq = 0;
let liveSaltMap = buildSaltMap();
let saltScoresLoaded = false;
let saltScoresLoading = false;
const liveMetaStaplesByFormat = new Map();
let exampleBudgetPct = 85;
let exampleIncludeRl = false;
let exampleVariantSeed = 0;
let exampleNormalPool = [];
let exampleCedhPool = [];
let exampleRlPool = [];
let examplePoolsLoadedFor = '';
let examplePoolsLoading = false;
const examplePoolsCache = new Map();
let simMode = 'pod4';
let simModeManualOverride = false;
let exampleCardOverrides = new Map();
let lastExampleLists = null;
let versionModalCtx = null;
let versionModalPrints = [];
let cachedHistoryItems = [];
let toastTimer = null;
let lastProfitAdvice = null;
let lastVoucherSim = null;
let activeTierTarget = 0;
let vsimCustomShares = [
  { place: '1º', recipients: 1, sharePct: 45 },
  { place: '2º', recipients: 1, sharePct: 25 },
  { place: '3º-4º', recipients: 2, sharePct: 30 },
];

function seedVsimSharesFromPreset(preset, players = state.players) {
  if (preset === 'custom') return;
  const seeded = calcVoucherDistribution({
    directPoolFace: 100,
    players: Math.max(1, players || 16),
    preset,
    roundingStep: 0,
  });
  if (seeded.rows.length > 0) {
    vsimCustomShares = seeded.rows.map((r) => ({
      place: r.place,
      recipients: Math.max(1, r.recipients),
      sharePct: Math.round(r.sharePct * 10) / 10,
    }));
  }
}

function suggestNextPlaceLabel() {
  let maxRank = 0;
  for (const row of vsimCustomShares) {
    const nums = String(row.place || '').match(/\d+/g);
    if (nums) {
      for (const n of nums) {
        const val = Number(n);
        if (Number.isFinite(val) && val > maxRank) maxRank = val;
      }
    }
  }
  const next = maxRank > 0 ? maxRank + 1 : vsimCustomShares.length + 1;
  return `${next}º`;
}

function getLimitedMaterialPerPlayer() {
  const meta = getFormatMeta(state.format);
  if (!meta.isLimited) return 0;
  const units = Math.max(0, Number(state.limitedUnitsPerPlayer) || 0);
  const unitCost = Math.max(0, Number(state.limitedUnitCost) || 0);
  const extra = Math.max(0, Number(state.limitedExtraPerPlayer) || 0);
  return Math.round((units * unitCost + extra) * 100) / 100;
}

function getFixedNonSimCosts(effectivePlayers) {
  const nonSim = state.prizes.filter((p) => !p.fromSimulator);
  let basePrizeCost = 0;
  let activePrizeCost = 0;
  for (const prize of nonSim) {
    const qty = Math.max(1, Math.floor(Number(prize?.qty) || 1));
    const baseMult = getPlaceMultiplier(prize?.place, state.players);
    const activeMult = getPlaceMultiplier(prize?.place, effectivePlayers);
    const minPlayers = Math.max(0, Math.floor(Number(prize?.minPlayers) || 0));
    const { unitPrice } = calcPrizeUnitPrice(prize, state.currency);
    if (minPlayers <= 0) basePrizeCost += unitPrice * qty * baseMult;
    if (minPlayers <= 0 || effectivePlayers >= minPlayers) {
      activePrizeCost += unitPrice * qty * activeMult;
    }
  }
  const matPerPlayer = getLimitedMaterialPerPlayer();
  const baseMatCost = matPerPlayer * (Number(state.players) || 0);
  const activeMatCost = matPerPlayer * (Number(effectivePlayers) || 0);
  return {
    nonSimPrizes: nonSim,
    fixedBaseCost: Math.round((basePrizeCost + (Number(state.extraCosts) || 0) + baseMatCost) * 100) / 100,
    fixedActiveCost: Math.round((activePrizeCost + (Number(state.extraCosts) || 0) + activeMatCost) * 100) / 100,
  };
}

function getNonVoucherMarketTotal(effectivePlayers) {
  let total = 0;
  for (const prize of state.prizes) {
    if (!prize || prize.kind === 'voucher') continue;
    const mp = Math.max(0, Math.floor(Number(prize?.minPlayers) || 0));
    if (mp > 0 && effectivePlayers < mp) continue;
    const qty = Math.max(1, Math.floor(Number(prize?.qty) || 1));
    const mult = getPlaceMultiplier(prize?.place, effectivePlayers);
    const { marketPrice } = calcPrizeUnitPrice(prize, state.currency);
    total += marketPrice * qty * mult;
  }
  return Math.round(total * 100) / 100;
}

function computeCreditEquilibrium(derivedEntryFee = null) {
  const effectivePlayers = simulatedPlayers !== null ? simulatedPlayers : state.players;
  const { nonSimPrizes, fixedBaseCost, fixedActiveCost } = getFixedNonSimCosts(effectivePlayers);
  const nonVoucherMarketTotal = getNonVoucherMarketTotal(effectivePlayers);
  const distributePct = Math.min(200, Math.max(0, parseNumInput(els.vsimDistPct) ?? 100));
  const storeMarginPct = Math.min(95, Math.max(0, parseNumInput(els.vsimMargin) ?? 40));
  const preset = els.vsimPreset?.value || 'top4';
  const voucherRoundingStep = parseNumInput(els.vsimRounding) ?? 1;
  if (preset !== 'custom') {
    seedVsimSharesFromPreset(preset, state.players);
  }
  const entryFeeForEq =
    state.profitMode === 'fixed-prizes'
      ? (derivedEntryFee !== null ? derivedEntryFee : calcTournament(getCalcInput()).entryFee)
      : state.fixedEntryFee;
  const eq = solveCreditTournamentEquilibrium({
    players: effectivePlayers,
    basePlayers: state.players,
    profitMode: state.profitMode,
    targetProfit: state.targetProfit,
    targetProfitPct: state.targetProfitPct,
    fixedEntryFee: entryFeeForEq,
    fixedBaseCost,
    fixedActiveCost,
    distributePct,
    nonVoucherMarketTotal,
    storeMarginPct,
    entryRoundingStep: state.roundingStep,
    voucherRoundingStep,
    preset: 'custom',
    customShares: vsimCustomShares,
  });
  return { eq, nonSimPrizes, fixedBaseCost, fixedActiveCost };
}

const $ = (id) => document.getElementById(id);

const els = {
  selectFormat: $('select-format'),
  selectEventType: $('select-event-type'),
  limitedCostSection: $('limited-cost-section'),
  lblLimitedUnits: $('lbl-limited-units'),
  limitedUnits: $('input-limited-units'),
  lblLimitedUnitCost: $('lbl-limited-unit-cost'),
  limitedUnitCost: $('input-limited-unit-cost'),
  limitedExtra: $('input-limited-extra'),
  limitedCostSummary: $('limited-cost-summary'),
  playerChips: $('player-chips'),
  players: $('input-players'),
  podsHint: $('pods-hint'),
  simActiveBanner: $('sim-active-banner'),
  simBannerLabel: $('sim-banner-label'),
  btnExitSim: $('btn-exit-sim'),
  profitFixed: $('input-profit-fixed'),
  profitPct: $('input-profit-pct'),
  fixedEntry: $('input-fixed-entry'),
  extraCosts: $('input-extra-costs'),
  prizeBudget: $('input-prize-budget'),
  rounding: $('select-rounding'),
  groupFixed: $('group-fixed'),
  groupPercent: $('group-percent'),
  groupEntry: $('group-entry'),
  groupRounding: $('group-rounding'),
  btnReset: $('btn-reset'),

  budgetMeter: $('budget-meter'),
  budgetMeterLabel: $('budget-meter-label'),
  budgetBar: $('budget-bar'),
  budgetMeterDetail: $('budget-meter-detail'),

  kpiEntryLabel: $('kpi-entry-label'),
  kpiEntry: $('kpi-entry'),
  kpiEntryMeta: $('kpi-entry-meta'),
  kpiPrizes: $('kpi-prizes'),
  kpiPrizesMeta: $('kpi-prizes-meta'),
  kpiLeverage: $('kpi-leverage'),
  kpiProfit: $('kpi-profit'),
  kpiProfitMeta: $('kpi-profit-meta'),
  kpiRevenue: $('kpi-revenue'),
  kpiBreakeven: $('kpi-breakeven'),
  kpiTipEntry: $('kpi-tip-entry'),
  kpiTipPrizes: $('kpi-tip-prizes'),
  kpiTipProfit: $('kpi-tip-profit'),
  kpiTipBreakeven: $('kpi-tip-breakeven'),
  modeFootnote: $('mode-footnote'),

  breakevenChart: $('breakeven-chart'),
  payoutChart: $('payout-chart'),

  breakdownCostLabel: $('breakdown-cost-label'),
  barPrizes: $('bar-prizes'),
  barMaterial: $('bar-material'),
  barExtra: $('bar-extra'),
  barProfit: $('bar-profit'),
  legPrizes: $('leg-prizes'),
  legMaterialWrap: $('leg-material-wrap'),
  legMaterial: $('leg-material'),
  legExtra: $('leg-extra'),
  legProfit: $('leg-profit'),

  tabCard: $('tab-card'),
  tabStaples: $('tab-staples'),
  tabVoucher: $('tab-voucher'),
  tabRaffle: $('tab-raffle'),
  vsPanelVoucher: $('vs-panel-voucher'),
  vsPanelSealed: $('vs-panel-sealed'),
  vsPanelCustom: $('vs-panel-custom'),
  cardSearch: $('card-search'),
  togglePrints: $('toggle-prints'),
  searchStatus: $('search-status'),
  searchError: $('search-error'),
  cardResults: $('card-results'),

  selectedCardBox: $('selected-card-box'),
  previewImg: $('preview-img'),
  previewName: $('preview-name'),
  previewMeta: $('preview-meta'),
  previewVersion: $('preview-version'),
  previewFinish: $('preview-finish'),
  previewCondition: $('preview-condition'),
  previewConditionHint: $('preview-condition-hint'),
  previewPlace: $('preview-place'),
  previewQty: $('preview-qty'),
  previewPrice: $('preview-price'),
  previewMarketNote: $('preview-market-note'),
  btnClearCard: $('btn-clear-card'),
  btnAddCard: $('btn-add-card'),
  savedCards: $('saved-cards'),
  savedCardsList: $('saved-cards-list'),
  savedCardsCount: $('saved-cards-count'),

  staplesQuery: $('staples-query'),
  staplesMin: $('staples-min'),
  staplesMax: $('staples-max'),
  staplesRlWrap: $('staples-rl-wrap'),
  staplesRlFilter: $('staples-rl-filter'),
  staplesPlace: $('staples-place'),
  staplesCountLabel: $('staples-count-label'),
  staplesError: $('staples-error'),
  staplesStatus: $('staples-status'),
  staplesGrid: $('staples-grid'),
  staplesPager: $('staples-pager'),
  btnStaplesMore: $('btn-staples-more'),
  tabBtnStaples: $('tab-btn-staples'),

  stapleListsCard: $('staple-lists-card'),
  toggleExampleRlWrap: $('toggle-example-rl-wrap'),
  toggleExampleRl: $('toggle-example-rl'),
  btnRerollExamples: $('btn-reroll-examples'),
  exampleBudgetLabel: $('example-budget-label'),
  exampleDestLabel: $('example-dest-label'),
  examplePoolStatus: $('example-pool-status'),
  exampleListsGrid: $('example-lists-grid'),

  customName: $('custom-name'),
  customPlace: $('custom-place'),
  customQty: $('custom-qty'),
  customPrice: $('custom-price'),
  btnAddCustom: $('btn-add-custom'),

  voucherFace: $('voucher-face'),
  voucherMargin: $('voucher-margin'),
  voucherPlace: $('voucher-place'),
  voucherQty: $('voucher-qty'),
  voucherLiveHint: $('voucher-live-hint'),
  btnAddVoucher: $('btn-add-voucher'),

  sealedName: $('sealed-name'),
  sealedCost: $('sealed-cost'),
  sealedMarket: $('sealed-market'),
  sealedPlace: $('sealed-place'),
  sealedQty: $('sealed-qty'),
  btnAddSealed: $('btn-add-sealed'),

  raffleName: $('raffle-name'),
  raffleCost: $('raffle-cost'),
  raffleMarket: $('raffle-market'),
  raffleQty: $('raffle-qty'),
  rafflePlace: $('raffle-place'),
  raffleLiveHint: $('raffle-live-hint'),
  btnAddRaffle: $('btn-add-raffle'),

  composerCard: $('composer-card'),
  profitAdviceBanner: $('profit-advice-banner'),
  profitAdviceMsg: $('profit-advice-msg'),
  profitAdviceSlots: $('profit-advice-slots'),
  btnAdviceStaples: $('btn-advice-staples'),
  tierTargetChips: $('tier-target-chips'),
  composerNewTier: $('composer-new-tier'),
  btnComposerAddTier: $('btn-composer-add-tier'),
  inputNewTier: $('input-new-tier'),
  btnAddTier: $('btn-add-tier'),

  vsimPoolGroup: $('vsim-pool-group'),
  vsimAutoPool: $('vsim-auto-pool'),
  vsimPoolNote: $('vsim-pool-note'),
  vsimAlert: $('vsim-alert'),
  vsimSubtitle: $('vsim-subtitle'),
  voucherSimCard: $('voucher-sim-card'),
  btnToggleVsim: $('btn-toggle-vsim'),
  vsimBody: $('vsim-body'),
  vsimCollapsedSummary: $('vsim-collapsed-summary'),
  vsimPctTotalBadge: $('vsim-pct-total-badge'),
  btnVsimNormalize: $('btn-vsim-normalize'),
  btnVsimAddRow: $('btn-vsim-add-row'),
  vsimDistPct: $('vsim-dist-pct'),
  vsimMargin: $('vsim-margin'),
  vsimPreset: $('vsim-preset'),
  vsimRounding: $('vsim-rounding'),
  vsimSummary: $('vsim-summary'),
  vsimTbody: $('vsim-tbody'),
  vsimRemainder: $('vsim-remainder'),
  btnClearAutoVouchers: $('btn-clear-auto-vouchers'),
  btnApplyVouchers: $('btn-apply-vouchers'),
  btnToggleTiersSection: $('btn-toggle-tiers-section'),
  prizePanelsBody: $('prize-panels-body'),

  navGuest: $('nav-guest'),
  navWorkspace: $('nav-workspace'),
  subnavTournaments: $('subnav-tournaments'),
  guestUpgradeCard: $('guest-upgrade-card'),
  tutorialScopeLabel: $('tutorial-scope-label'),
  tutorialGuestCta: $('tutorial-guest-cta'),
  tutorialAuthSection: $('tutorial-auth-section'),

  viewLanding: $('view-landing'),
  historyCount: $('history-count'),
  viewDesigner: $('view-designer'),
  viewCedh: $('view-cedh'),
  viewHistory: $('view-history'),
  viewInsights: $('view-insights'),
  viewLeaguesBeta: $('view-leagues-beta'),
  viewStockBeta: $('view-stock-beta'),
  viewZoneBeta: $('view-zone-beta'),
  viewTutorial: $('view-tutorial'),

  simTitle: $('sim-title'),
  simSubtitle: $('sim-subtitle'),
  simMaterialGroup: $('sim-material-group'),
  simMaterialPerPlayer: $('sim-material-per-player'),
  simStandingsSub: $('sim-standings-sub'),
  simMatrixTitle: $('sim-matrix-title'),
  simMatrixSub: $('sim-matrix-sub'),
  simMatrixCol0: $('sim-matrix-col0'),
  simMatrixCol2: $('sim-matrix-col2'),
  lblCedhPodPrize: $('lbl-cedh-pod-prize'),
  cedhKpiBountyLabel: $('cedh-kpi-bounty-label'),
  cedhPlayers: $('cedh-players'),
  cedhEntry: $('cedh-entry'),
  cedhRounds: $('cedh-rounds'),
  cedhPodPrize: $('cedh-pod-prize'),
  btnCedhMatchEntry: $('btn-cedh-match-entry'),
  btnCedhImport: $('btn-cedh-import'),
  cedhDrawPct: $('cedh-draw-pct'),
  cedhDistPct: $('cedh-dist-pct'),
  cedhMarginPct: $('cedh-margin-pct'),
  cedhExtra: $('cedh-extra'),
  cedhPreset: $('cedh-preset'),
  cedhRounding: $('cedh-rounding'),
  cedhOverflowAlert: $('cedh-overflow-alert'),
  cedhKpiRev: $('cedh-kpi-rev'),
  cedhKpiRevMeta: $('cedh-kpi-rev-meta'),
  cedhKpiBounty: $('cedh-kpi-bounty'),
  cedhKpiBountyMeta: $('cedh-kpi-bounty-meta'),
  cedhKpiPos: $('cedh-kpi-pos'),
  cedhKpiPosMeta: $('cedh-kpi-pos-meta'),
  cedhKpiProfit: $('cedh-kpi-profit'),
  cedhKpiProfitMeta: $('cedh-kpi-profit-meta'),
  cedhStandingsTbody: $('cedh-standings-tbody'),
  cedhMatrixTbody: $('cedh-matrix-tbody'),

  btnOpenSave: $('btn-open-save'),
  saveDialog: $('save-tournament-dialog'),
  saveForm: $('save-tournament-form'),
  saveDialogClose: $('save-dialog-close'),
  saveName: $('save-name'),
  saveDate: $('save-date'),
  saveFormat: $('save-format'),
  saveEventType: $('save-event-type'),
  savePlanned: $('save-planned'),
  saveActual: $('save-actual'),
  saveTags: $('save-tags'),
  saveNotes: $('save-notes'),
  savePreviewBox: $('save-preview-box'),

  histFormat: $('hist-format'),
  histEventType: $('hist-event-type'),
  histFrom: $('hist-from'),
  histTo: $('hist-to'),
  histQ: $('hist-q'),
  btnExportHistory: $('btn-export-history'),
  historyEmpty: $('history-empty'),
  historyTableWrap: $('history-table-wrap'),
  historyTbody: $('history-tbody'),

  insFormat: $('ins-format'),
  insEventType: $('ins-event-type'),
  insFrom: $('ins-from'),
  insTo: $('ins-to'),
  insightsCurrencyWarn: $('insights-currency-warn'),
  insightsEmpty: $('insights-empty'),
  insightsBody: $('insights-body'),
  insKpiProfit: $('ins-kpi-profit'),
  insKpiProfitMeta: $('ins-kpi-profit-meta'),
  insKpiPlayers: $('ins-kpi-players'),
  insKpiPlayersMeta: $('ins-kpi-players-meta'),
  insKpiPerPlayer: $('ins-kpi-per-player'),
  insKpiPerPlayerMeta: $('ins-kpi-per-player-meta'),
  insKpiSavings: $('ins-kpi-savings'),
  insKpiSavingsMeta: $('ins-kpi-savings-meta'),
  insKpiStock: $('ins-kpi-stock'),
  insKpiStockMeta: $('ins-kpi-stock-meta'),
  insKpiFeelgood: $('ins-kpi-feelgood'),
  insKpiFeelgoodMeta: $('ins-kpi-feelgood-meta'),
  insightsTimelineChart: $('insights-timeline-chart'),
  insightsFormatRanking: $('insights-format-ranking'),
  insightsPrizeMix: $('insights-prize-mix'),
  insightsRecommendations: $('insights-recommendations'),
  toast: $('toast'),

  prizeCount: $('prize-count'),
  missingPriceWarning: $('missing-price-warning'),
  prizePanels: $('prize-panels'),
  prizeGrandTotals: $('prize-grand-totals'),
  grandPlayersLabel: $('grand-players-label'),
  tfootMarket: $('tfoot-market'),
  tfootSavings: $('tfoot-savings'),
  tfootCost: $('tfoot-cost'),

  imageDialog: $('image-dialog'),
  dialogTitle: $('dialog-title'),
  dialogImg: $('dialog-img'),
  dialogClose: $('dialog-close'),

  versionDialog: $('card-version-dialog'),
  verCardName: $('ver-card-name'),
  verCardMeta: $('ver-card-meta'),
  verImg: $('ver-img'),
  verSelect: $('ver-select'),
  verFinish: $('ver-finish'),
  verCondition: $('ver-condition'),
  verPlace: $('ver-place'),
  verQty: $('ver-qty'),
  verTier: $('ver-tier'),
  verPrice: $('ver-price'),
  verSurchargeNote: $('ver-surcharge-note'),
  verMarketNote: $('ver-market-note'),
  verDialogClose: $('ver-dialog-close'),
  btnConfirmVersion: $('btn-confirm-version'),
};

function getCalcInput(overrides = {}) {
  return {
    ...state,
    format: getFormatMeta(state.format).id,
    basePlayers: state.players,
    players: simulatedPlayers !== null ? simulatedPlayers : state.players,
    ...overrides,
  };
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...state, prizes: [] }));
  } catch {
    // Ignore storage quota errors
  }
}

function currencySymbol(cur = state.currency) {
  return cur === 'usd' ? '$' : '€';
}

function makeId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeScryfallCard(card) {
  const face = Array.isArray(card.card_faces) && card.card_faces[0] ? card.card_faces[0] : null;
  const imgs = card.image_uris || face?.image_uris || {};
  const prices = card.prices || {};
  return {
    id: card.id,
    name: card.name,
    setName: card.set_name || '',
    setCode: (card.set || '').toUpperCase(),
    collectorNumber: card.collector_number || '',
    releasedAt: card.released_at || '',
    reserved: !!card.reserved,
    printsSearchUri: card.prints_search_uri || '',
    digital: !!card.digital,
    finishes: Array.isArray(card.finishes) ? card.finishes : [],
    lang: card.lang || 'en',
    rarity: card.rarity || '',
    typeLine: card.type_line || '',
    imageSmall: imgs.small || imgs.normal || '',
    imageNormal: imgs.normal || imgs.large || imgs.small || '',
    scryfallUri: card.scryfall_uri || '',
    prices: {
      eur: prices.eur ?? null,
      eur_foil: prices.eur_foil ?? null,
      usd: prices.usd ?? null,
      usd_foil: prices.usd_foil ?? null,
    },
  };
}

async function scryfallSearchPage(params, page = 1, signal) {
  const searchParams = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') searchParams.set(k, String(v));
  }
  searchParams.set('page', String(page));
  const cacheKey = `page:${searchParams.toString()}`;
  const cached = scryfallCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < SCRYFALL_CACHE_TTL_MS) {
    return cached.payload;
  }

  const url = `https://api.scryfall.com/cards/search?${searchParams.toString()}`;
  const res = await fetch(url, {
    signal,
    headers: { Accept: 'application/json' },
  });

  if (res.status === 404) {
    const empty = { cards: [], totalCards: 0, hasMore: false, nextPage: page };
    scryfallCache.set(cacheKey, { ts: Date.now(), payload: empty });
    return empty;
  }
  if (!res.ok) {
    const err = new Error(`Scryfall devolvió error ${res.status}. Inténtalo en unos segundos.`);
    err.status = res.status;
    throw err;
  }

  const body = await res.json();
  const cards = (Array.isArray(body.data) ? body.data : []).map(normalizeScryfallCard);
  const payload = {
    cards,
    totalCards: Number(body.total_cards) || cards.length,
    hasMore: !!body.has_more,
    nextPage: page + 1,
  };
  scryfallCache.set(cacheKey, { ts: Date.now(), payload });
  return payload;
}

async function scryfallSearch(params, limit = 20, signal) {
  const page = await scryfallSearchPage(params, 1, signal);
  return limit > 0 ? page.cards.slice(0, limit) : page.cards;
}

async function fetchScryfallCards(query, unique, signal) {
  const params = { q: query, unique };
  if (unique === 'prints') {
    params.order = 'released';
    params.dir = 'desc';
  }
  return scryfallSearch(params, 20, signal);
}

async function fetchPrints(card) {
  if (!card) return [];
  if (card.printsSearchUri) {
    const cacheKey = `prints:${card.printsSearchUri}`;
    const cached = scryfallCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < SCRYFALL_CACHE_TTL_MS) return cached.cards;
    try {
      const res = await fetch(card.printsSearchUri, { headers: { Accept: 'application/json' } });
      if (res.ok) {
        const body = await res.json();
        const cards = (Array.isArray(body.data) ? body.data : [])
          .map(normalizeScryfallCard)
          .filter((c) => !c.digital)
          .slice(0, 120);
        scryfallCache.set(cacheKey, { ts: Date.now(), cards });
        return cards;
      }
    } catch {
      // Fall back to exact-name search below
    }
  }
  try {
    const cards = await scryfallSearch(
      { q: `!"${card.name}"`, unique: 'prints', order: 'released', dir: 'desc' },
      120
    );
    return cards.filter((c) => !c.digital).slice(0, 120);
  } catch {
    return [];
  }
}

function printOptionLabel(card) {
  const year = card.releasedAt ? card.releasedAt.slice(0, 4) : '';
  const market = getMarketPrice(card.prices, state.currency, 'nonfoil');
  const price = market.price !== null ? formatMoney(market.price, state.currency) : '—';
  return `${card.setCode} · ${card.setName}${card.collectorNumber ? ` #${card.collectorNumber}` : ''}${
    year ? ` (${year})` : ''
  } — ${price}`;
}

const CONDITIONS = [
  ['MT', 'MT · Mint'],
  ['NM', 'NM · Near Mint'],
  ['EX', 'EX · Excellent'],
  ['GD', 'GD · Good'],
  ['LP', 'LP · Light Played'],
  ['PL', 'PL · Played'],
  ['PO', 'PO · Poor'],
];

function parseNumInput(el) {
  const raw = String(el?.value ?? '').trim();
  if (raw === '') return null;
  const n = Number(raw.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function parseQtyInput(el) {
  const n = parseNumInput(el);
  return n !== null && n >= 1 ? Math.floor(n) : 1;
}

const SF_ICON_PATHS = {
  voucher:
    '<rect x="1.5" y="3.5" width="13" height="9" rx="1.6"/><path d="M5.5 3.5v9M1.5 8h1.5M13 8h1.5" stroke-linecap="round"/>',
  sealed:
    '<path d="M8 1.8 13.5 4.8v6.4L8 14.2l-5.5-3V4.8L8 1.8Z" stroke-linejoin="round"/><path d="M2.5 4.8 8 7.8l5.5-3M8 7.8v6.4" stroke-linejoin="round"/>',
  raffle:
    '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><circle cx="5.5" cy="5.5" r="0.8" fill="currentColor" stroke="none"/><circle cx="10.5" cy="5.5" r="0.8" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="0.8" fill="currentColor" stroke="none"/><circle cx="5.5" cy="10.5" r="0.8" fill="currentColor" stroke="none"/><circle cx="10.5" cy="10.5" r="0.8" fill="currentColor" stroke="none"/>',
  star:
    '<path d="M8 2l1.8 3.7 4 .6-2.9 2.8.7 4L8 11.2 4.4 13.1l.7-4-2.9-2.8 4-.6L8 2Z" stroke-linejoin="round"/>',
  alert:
    '<path d="M8 2.2 14.2 13H1.8L8 2.2Z" stroke-linejoin="round"/><path d="M8 6.4v3.2M8 11.4h.01" stroke-linecap="round"/>',
  bulb:
    '<path d="M6 12.2h4M6.6 14h2.8M8 2a4.2 4.2 0 0 0-2.5 7.6c.5.4.8 1 .8 1.6v.3h3.4v-.3c0-.6.3-1.2.8-1.6A4.2 4.2 0 0 0 8 2Z" stroke-linecap="round" stroke-linejoin="round"/>',
};

function sfIcon(name) {
  const path = SF_ICON_PATHS[name] || SF_ICON_PATHS.star;
  return `<svg class="sf-svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${path}</svg>`;
}

function addTierTarget(n) {
  const val = Math.floor(Number(n) || 0);
  if (val < 2) return;
  if (!Array.isArray(state.tierTargets)) state.tierTargets = [];
  if (!state.tierTargets.includes(val)) {
    state.tierTargets = [...state.tierTargets, val].sort((a, b) => a - b);
  }
  activeTierTarget = val;
  render();
}

function syncTierTargets(result) {
  const cutoffs = Array.isArray(result?.tierCutoffs) ? result.tierCutoffs : [];
  if (activeTierTarget > 0 && !cutoffs.includes(activeTierTarget)) activeTierTarget = 0;
  els.tierTargetChips.textContent = '';

  const baseBtn = document.createElement('button');
  baseBtn.type = 'button';
  baseBtn.className = `chip${activeTierTarget === 0 ? ' active' : ''}`;
  baseBtn.textContent = 'Base';
  baseBtn.addEventListener('click', () => {
    activeTierTarget = 0;
    render();
  });
  els.tierTargetChips.appendChild(baseBtn);

  for (const n of cutoffs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `chip${activeTierTarget === n ? ' active' : ''}`;
    btn.textContent = `≥${n} jug.`;
    btn.addEventListener('click', () => {
      activeTierTarget = n;
      render();
    });
    els.tierTargetChips.appendChild(btn);
  }
}

function buildStaplesQuery(includePrefer = true, rlOverride = null) {
  const cur = state.currency === 'usd' ? 'usd' : 'eur';
  const meta = getFormatMeta(state.format);
  const parts = [];
  if (meta.scryfallQuery) parts.push(meta.scryfallQuery);
  parts.push('game:paper', '-t:basic', '-st:memorabilia');
  const qText = String(els.staplesQuery?.value ?? '').trim();
  if (qText) parts.push(qText);
  const rlMode = meta.hasReservedList ? rlOverride || els.staplesRlFilter?.value || 'all' : 'all';
  if (rlMode === 'no_rl') parts.push('-is:reserved');
  if (rlMode === 'only_rl') parts.push('is:reserved');
  if (includePrefer) parts.push(`prefer:${cur}-low`);
  if (state.stapleMin > 0) parts.push(`${cur}>=${state.stapleMin}`);
  if (state.stapleMax > 0) parts.push(`${cur}<=${state.stapleMax}`);
  return parts.join(' ');
}

function tierDestLabel(mp = activeTierTarget) {
  return mp > 0 ? `≥${mp} jug.` : 'Base';
}

function setExampleDestLabel() {
  if (!els.exampleDestLabel) return;
  els.exampleDestLabel.textContent = 'Se aplicarán al tramo: ';
  const strong = document.createElement('strong');
  strong.textContent = tierDestLabel();
  els.exampleDestLabel.appendChild(strong);
}

function isUserAuthenticated() {
  return Boolean(getCurrentUser()) || !isCloudAuthRequired();
}

function syncGuestComposerTabs() {
  const authed = isUserAuthenticated();
  const cardTabBtn = document.querySelector('[data-add-tab="card"]');
  const staplesTabBtn = document.querySelector('[data-add-tab="staples"]');
  cardTabBtn?.classList.toggle('hidden', !authed);
  staplesTabBtn?.classList.toggle('hidden', !authed);
  document.querySelector('.dest-bar')?.classList.toggle('hidden', !authed);
  document.querySelector('.tier-create-bar')?.classList.toggle('hidden', !authed);

  if (!authed && (activeAddTab === 'card' || activeAddTab === 'staples')) {
    activeAddTab = 'voucher';
  }
  document
    .querySelectorAll('[data-add-tab]')
    .forEach((b) => b.classList.toggle('active', b.dataset.addTab === activeAddTab));
  els.tabCard?.classList.toggle('hidden', !authed || activeAddTab !== 'card');
  els.tabStaples?.classList.toggle('hidden', !authed || activeAddTab !== 'staples');
  els.tabVoucher?.classList.toggle('hidden', activeAddTab !== 'voucher');
  els.tabRaffle?.classList.toggle('hidden', activeAddTab !== 'raffle');
}

function syncCreditAutoPrizes() {
  const authed = isUserAuthenticated();
  if (!authed && state.profitMode === 'entry') {
    state.profitMode = 'fixed';
  }
  if (state.profitMode === 'fixed-prizes') {
    creditAutoApplied = false;
    state.prizes = state.prizes.filter((p) => !p.fromSimulator);
    if (!authed) {
      state.tierTargets = [];
      activeTierTarget = 0;
    }
    lastCreditEq = null;
    return null;
  }
  if (!authed || creditAutoApplied) {
    const { eq, nonSimPrizes } = computeCreditEquilibrium();
    lastCreditEq = eq;
    const effectivePlayers = simulatedPlayers !== null ? simulatedPlayers : state.players;
    const creditItems = buildCreditPrizeItems(
      eq.sim.rows,
      eq.storeMarginPct,
      state.currency,
      effectivePlayers
    );
    state.prizes = [...nonSimPrizes, ...creditItems];
    if (!authed) {
      state.tierTargets = [];
      activeTierTarget = 0;
    }
    return eq;
  }
  lastCreditEq = null;
  return null;
}

function applyAuthModeUI() {
  const authed = isUserAuthenticated();
  els.navGuest?.classList.toggle('hidden', authed);
  els.navWorkspace?.classList.toggle('hidden', !authed);
  els.btnOpenSave?.classList.toggle('hidden', !authed);
  els.btnApplyVouchers?.classList.toggle('hidden', !authed);
  els.btnClearAutoVouchers?.classList.toggle(
    'hidden',
    !(authed && creditAutoApplied && state.profitMode !== 'fixed-prizes')
  );
  els.guestUpgradeCard?.classList.toggle('hidden', authed);
  els.tutorialGuestCta?.classList.toggle('hidden', authed);
  els.tutorialAuthSection?.classList.toggle('hidden', !authed);

  els.tutorialScopeLabel && (els.tutorialScopeLabel.textContent = authed
    ? 'Recorrido animado completo: calculadora, cartas, tramos e historial'
    : 'Recorrido animado de la calculadora de crédito');

  tutorialPlayer?.refreshAuthMode();

  // Hide Entry mode & full Prize Forge in guest mode
  const entryBtn = document.querySelector('[data-mode="entry"]');
  if (entryBtn) entryBtn.classList.toggle('hidden', !authed);
  syncGuestComposerTabs();

  const panelsSection = $('prize-panels-section');
  if (!authed) {
    if (state.profitMode === 'entry') state.profitMode = 'fixed';
    const showGuestFixedPrizes = state.profitMode === 'fixed-prizes';
    els.stapleListsCard?.classList.add('hidden');
    els.composerCard?.classList.toggle('hidden', !showGuestFixedPrizes);
    panelsSection?.classList.toggle('hidden', !showGuestFixedPrizes);
    els.profitAdviceBanner?.classList.add('hidden');
    if (els.vsimSubtitle) {
      els.vsimSubtitle.textContent =
        'Calcula el crédito disponible según el % a repartir del recaudado, descontando el PVP de premios no-vale.';
    }
    syncCreditAutoPrizes();
  } else {
    els.composerCard?.classList.remove('hidden');
    panelsSection?.classList.remove('hidden');
    if (els.vsimSubtitle) {
      els.vsimSubtitle.textContent =
        'Calcula el crédito disponible según el % a repartir del recaudado, descontando el PVP de los premios no-vale ya seleccionados.';
    }
    ensureExamplePoolsLoaded();
  }

  const authedOnlyViews = new Set(['cedh', 'history', 'insights', 'stock-beta', 'zone-beta']);
  if (!authed && authedOnlyViews.has(activeView)) {
    switchView('landing');
  } else {
    switchView(activeView);
  }
}

function syncAddButtonLabels() {
  const label = `Añadir a ${tierDestLabel()}`;
  [els.btnAddCard, els.btnAddVoucher, els.btnAddSealed, els.btnAddCustom, els.btnAddRaffle].forEach(
    (btn) => {
      if (btn) btn.textContent = label;
    }
  );
  setExampleDestLabel();
}

function pushCardPrize(
  card,
  {
    finish = 'nonfoil',
    place = '1º',
    qty = 1,
    manualPrice = null,
    condition = 'NM',
    minPlayers = 0,
    fromExampleList = false,
  } = {}
) {
  state.prizes.push({
    id: makeId(),
    kind: 'card',
    fromExampleList: !!fromExampleList,
    scryfallId: card.id,
    name: card.name,
    setName: card.setName || '',
    setCode: card.setCode || '',
    collectorNumber: card.collectorNumber || '',
    releasedAt: card.releasedAt || '',
    reserved: !!card.reserved,
    printsSearchUri: card.printsSearchUri || '',
    imageSmall: card.imageSmall || '',
    imageUrl: card.imageNormal || card.imageSmall || '',
    finish,
    condition,
    place,
    qty,
    minPlayers,
    prices: card.prices || { eur: null, eur_foil: null, usd: null, usd_foil: null },
    manualPrice,
  });
  ensureCardCached(card).then(() => renderSavedCards());
}

function renderPlayerChips(meta) {
  if (!els.playerChips) return;
  const presets = Array.isArray(meta.playerPresets) ? meta.playerPresets : [8, 12, 16, 24, 32];
  els.playerChips.textContent = '';
  for (const n of presets) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `chip${Number(state.players) === n ? ' active' : ''}`;
    btn.dataset.players = String(n);
    btn.textContent = String(n);
    btn.addEventListener('click', () => {
      simulatedPlayers = null;
      state.players = n;
      render();
    });
    els.playerChips.appendChild(btn);
  }
}

function syncFormatUI(meta) {
  if (els.selectFormat) els.selectFormat.value = meta.id;
  if (els.selectEventType) els.selectEventType.value = state.eventType || meta.defaultEventType || 'weekly';

  if (els.limitedCostSection) {
    els.limitedCostSection.classList.toggle('hidden', !meta.isLimited);
    if (meta.isLimited && meta.limitedDefaults) {
      if (els.lblLimitedUnits) els.lblLimitedUnits.textContent = meta.limitedDefaults.unitLabel;
      if (els.lblLimitedUnitCost) {
        els.lblLimitedUnitCost.innerHTML = `${meta.limitedDefaults.costLabel} (<span class="cur-symbol">${currencySymbol()}</span>)`;
      }
      if (els.limitedUnits) els.limitedUnits.value = String(state.limitedUnitsPerPlayer ?? meta.limitedDefaults.unitsPerPlayer);
      if (els.limitedUnitCost) els.limitedUnitCost.value = String(state.limitedUnitCost ?? meta.limitedDefaults.unitCost);
      if (els.limitedExtra) els.limitedExtra.value = String(state.limitedExtraPerPlayer ?? 0);
      if (els.limitedCostSummary) {
        const effPlayers = simulatedPlayers !== null ? simulatedPlayers : state.players;
        const perP = getLimitedMaterialPerPlayer();
        els.limitedCostSummary.textContent = `${formatMoney(perP, state.currency)} / jug. · Total: ${formatMoney(perP * effPlayers, state.currency)}`;
      }
    }
  }

  if (els.tabBtnStaples) {
    els.tabBtnStaples.textContent = meta.isLimited ? 'Staples MTG' : `Staples ${meta.label}`;
  }
  if (els.cardSearch) {
    els.cardSearch.placeholder =
      meta.id === 'commander'
        ? 'Buscar carta de Commander (Rhystic Study, Ancient Tomb, Sol Ring…)'
        : meta.id === 'pauper'
          ? 'Buscar carta de Pauper (Lightning Bolt, Snuff Out, Lorien Revealed…)'
          : `Buscar carta de ${meta.label} (Thoughtseize, Boseiju, The One Ring…)`;
  }
  if (els.toggleExampleRlWrap) {
    els.toggleExampleRlWrap.classList.toggle('hidden', !meta.hasReservedList);
  }
  if (els.staplesRlWrap) {
    els.staplesRlWrap.classList.toggle('hidden', !meta.hasReservedList);
  }
  if (!meta.hasReservedList && exampleIncludeRl) {
    exampleIncludeRl = false;
  }
}

function syncControlsFromState() {
  const meta = getFormatMeta(state.format);
  syncFormatUI(meta);

  els.players.value = state.players;
  const struct = calcMatchStructure(state.players, meta.id);
  if (struct.matchMode === 'pod4') {
    els.podsHint.textContent =
      struct.players <= 0
        ? '0 mesas'
        : struct.remainder === 0
          ? `${struct.fullTables} ${struct.fullTables === 1 ? 'mesa' : 'mesas'} de 4 jugadores`
          : `${struct.tables} mesas (${struct.fullTables} de 4 + ${struct.remainder} en espera)`;
  } else {
    const parts = [`${struct.tables} ${struct.tables === 1 ? 'mesa' : 'mesas'} 1v1`];
    if (struct.byes > 0) parts.push(`${struct.byes} bye`);
    if (struct.recommendedRounds > 0) parts.push(`${struct.recommendedRounds} rondas`);
    if (struct.recommendedCut) parts.push(struct.recommendedCut);
    els.podsHint.textContent = struct.players <= 1 ? 'Mín. 2 jugadores' : parts.join(' · ');
  }
  renderPlayerChips(meta);

  const isSim = simulatedPlayers !== null && simulatedPlayers !== state.players;
  els.simActiveBanner.classList.toggle('hidden', !isSim);
  if (isSim) {
    els.simBannerLabel.textContent = `Simulando ${simulatedPlayers} jug. (base: ${state.players})`;
  }

  els.profitFixed.value = state.targetProfit;
  els.profitPct.value = state.targetProfitPct;
  els.fixedEntry.value = state.fixedEntryFee;
  els.extraCosts.value = state.extraCosts;
  els.prizeBudget.value = state.prizeBudget;
  els.rounding.value = String(state.roundingStep);
  els.staplesMin.value = state.stapleMin;
  els.staplesMax.value = state.stapleMax;
  syncAddButtonLabels();

  document.querySelectorAll('[data-currency]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.currency === state.currency);
  });
  document.querySelectorAll('.cur-symbol').forEach((el) => {
    el.textContent = currencySymbol();
  });
  document.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === state.profitMode);
  });
  document.querySelectorAll('[data-players]').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.players) === Number(state.players));
  });

  const authed = isUserAuthenticated();
  const entryBtn = document.querySelector('[data-mode="entry"]');
  if (entryBtn) entryBtn.classList.toggle('hidden', !authed);
  syncGuestComposerTabs();
  const showComposerAndPanels = authed || state.profitMode === 'fixed-prizes';
  els.composerCard?.classList.toggle('hidden', !showComposerAndPanels);
  $('prize-panels-section')?.classList.toggle('hidden', !showComposerAndPanels);

  els.groupFixed.classList.toggle('hidden', state.profitMode !== 'fixed');
  els.groupPercent.classList.toggle('hidden', state.profitMode !== 'percent');
  els.groupEntry.classList.toggle('hidden', state.profitMode !== 'entry');
  els.groupRounding.classList.toggle('hidden', state.profitMode === 'entry');
  if (els.modeFootnote) {
    els.modeFootnote.textContent =
      state.profitMode === 'entry'
        ? 'Cambia de modo en la barra superior. La entrada base permanece fija al subir tramos.'
        : state.profitMode === 'fixed'
          ? 'Cambia de modo en la barra superior. Calcula la entrada para asegurar tu beneficio fijo.'
          : state.profitMode === 'fixed-prizes'
            ? 'Asigna un % de margen independiente a cada premio para calcular la entrada recomendada.'
            : 'Cambia de modo en la barra superior. Calcula la entrada aplicando tu margen sobre el coste total.';
  }
}

function renderSummary(result) {
  const cur = result.currency;
  els.kpiEntryLabel.textContent =
    state.profitMode === 'entry' ? 'Entrada fija / jug.' : 'Entrada recomendada / jug.';
  els.kpiEntry.textContent = formatMoney(result.entryFee, cur);
  els.kpiEntryMeta.textContent =
    state.profitMode === 'entry'
      ? `Premios / ingreso: ${result.revenueSharePct.toFixed(1)}%`
      : `Exacta: ${formatMoney(result.rawEntryFee, cur)}`;

  els.kpiPrizes.textContent = formatMoney(result.prizeTotal, cur);
  const showLeverage = result.prizeLeverageRatio > 1.01;
  els.kpiLeverage.classList.toggle('hidden', !showLeverage);
  if (showLeverage) {
    els.kpiLeverage.textContent = `${result.prizeLeverageRatio.toFixed(2).replace('.', ',')}x PVP`;
  }
  els.kpiPrizesMeta.textContent = '';
  const mktSpan = document.createElement('span');
  mktSpan.className = 'kpi-nowrap';
  mktSpan.textContent = `Valor mercado: ${formatMoney(result.prizeMarketTotal, cur)}`;
  els.kpiPrizesMeta.appendChild(mktSpan);
  if (Math.abs(result.acquisitionSavings) >= 0.01) {
    const sep = document.createTextNode(' · ');
    const savSpan = document.createElement('span');
    savSpan.className = `kpi-nowrap ${result.acquisitionSavings > 0 ? 'is-save' : 'is-over'}`;
    savSpan.textContent =
      result.acquisitionSavings > 0
        ? `ahorro ${formatMoney(result.acquisitionSavings, cur)}`
        : `sobrecoste ${formatMoney(Math.abs(result.acquisitionSavings), cur)}`;
    els.kpiPrizesMeta.append(sep, savSpan);
  }

  els.kpiProfit.textContent = formatMoney(result.actualProfit, cur);
  els.kpiProfit.classList.toggle('positive', result.actualProfit > 0);
  els.kpiProfit.classList.toggle('negative', result.actualProfit < 0);
  els.kpiProfitMeta.textContent = `Margen: ${result.profitMarginPct.toFixed(1)}% · ${formatMoney(
    result.profitPerPlayer,
    cur
  )} / jug.`;

  els.kpiBreakeven.textContent =
    result.breakEvenPlayers === null ? '—' : `${result.breakEvenPlayers} jug.`;
  els.kpiRevenue.textContent = `Recaudación: ${formatMoney(result.actualRevenue, cur)}`;

  if (els.kpiTipEntry) {
    els.kpiTipEntry.textContent =
      state.profitMode === 'entry'
        ? `Entrada fija de ${formatMoney(result.entryFee, cur)} por participante (${result.players} jug. = ${formatMoney(result.actualRevenue, cur)}).`
        : `Entrada recomendada: ${formatMoney(result.entryFee, cur)} (cálculo exacto: ${formatMoney(result.rawEntryFee, cur)}).`;
  }
  if (els.kpiTipPrizes) {
    els.kpiTipPrizes.textContent = `Coste real: ${formatMoney(result.prizeTotal, cur)} frente a ${formatMoney(result.prizeMarketTotal, cur)} en valor percibido (${result.prizeLeverageRatio.toFixed(2).replace('.', ',')}x).`;
  }
  if (els.kpiTipProfit) {
    els.kpiTipProfit.textContent = `Recaudación (${formatMoney(result.actualRevenue, cur)}) − Coste total (${formatMoney(result.totalCost, cur)}) = ${formatMoney(result.actualProfit, cur)}.`;
  }
  if (els.kpiTipBreakeven) {
    els.kpiTipBreakeven.textContent =
      result.breakEvenPlayers === null
        ? 'No hay punto de equilibrio con la entrada actual (0 €).'
        : `Necesitas al menos ${result.breakEvenPlayers} jugadores a ${formatMoney(result.entryFee, cur)} para cubrir ${formatMoney(result.totalCost, cur)} de costes.`;
  }

  // Budget meter in sidebar
  const hasBudget = result.budgetUsedPct !== null;
  els.budgetMeter.classList.toggle('hidden', !hasBudget);
  if (hasBudget) {
    const pct = result.budgetUsedPct;
    els.budgetMeterLabel.textContent = `${pct.toFixed(0)}%`;
    els.budgetBar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
    els.budgetBar.classList.toggle('is-warn', pct > 90 && pct <= 100);
    els.budgetBar.classList.toggle('is-over', pct > 100);
    const diff = result.prizeBudget - result.prizeTotal;
    els.budgetMeterDetail.textContent =
      diff >= 0
        ? `Disponible: ${formatMoney(diff, cur)}`
        : `Excedido en ${formatMoney(Math.abs(diff), cur)}`;
  }

  // Cost breakdown bar
  els.breakdownCostLabel.textContent = formatMoney(result.totalCost, cur);
  const denom = Math.max(result.actualRevenue, result.totalCost, 0.01);
  const prizesPct = Math.max(0, Math.min(100, (result.prizeTotal / denom) * 100));
  const matCost = result.limitedMaterialTotal || 0;
  const matPct = Math.max(0, Math.min(100 - prizesPct, (matCost / denom) * 100));
  const extraPct = Math.max(0, Math.min(100 - prizesPct - matPct, (result.extraCosts / denom) * 100));
  const profitPct =
    result.actualProfit > 0
      ? Math.max(0, Math.min(100 - prizesPct - matPct - extraPct, (result.actualProfit / denom) * 100))
      : 0;

  els.barPrizes.style.width = `${prizesPct}%`;
  if (els.barMaterial) els.barMaterial.style.width = `${matPct}%`;
  els.barExtra.style.width = `${extraPct}%`;
  els.barProfit.style.width = `${profitPct}%`;
  els.legPrizes.textContent = `${Math.round(prizesPct)}%`;
  if (els.legMaterialWrap) els.legMaterialWrap.classList.toggle('hidden', !result.isLimited);
  if (els.legMaterial) els.legMaterial.textContent = `${Math.round(matPct)}%`;
  els.legExtra.textContent = `${Math.round(extraPct)}%`;
  els.legProfit.textContent = `${Math.round(profitPct)}%`;

  els.prizeCount.textContent = String(result.totalItems);
  els.missingPriceWarning.textContent =
    result.missingPrices > 0
      ? `${result.missingPrices} ${result.missingPrices === 1 ? 'artículo sin precio' : 'artículos sin precio'}`
      : '';
}

function openImageDialog(title, src, cardId = null) {
  if (!src) return;
  els.dialogTitle.textContent = title;
  els.dialogImg.src = getCachedObjectUrl(cardId) || src;
  els.dialogImg.alt = title;
  if (cardId) {
    getImageUrl(cardId, src).then((url) => {
      if (url && url !== src) els.dialogImg.src = url;
    });
  }
  if (typeof els.imageDialog.showModal === 'function') {
    els.imageDialog.showModal();
  }
}

function buildPrizeRow(item, result, tiers) {
  const tr = document.createElement('tr');

  // Prize cell
  const tdPrize = document.createElement('td');
  const wrap = document.createElement('div');
  wrap.className = 'prize-cell';

  if (item.imageUrl) {
    const thumbBtn = document.createElement('button');
    thumbBtn.type = 'button';
    thumbBtn.className = 'thumb-btn';
    thumbBtn.title = `Ver imagen de ${item.name}`;
    const img = document.createElement('img');
    img.className = 'row-thumb';
    const remoteThumb = item.imageSmall || item.imageUrl;
    img.src = getCachedObjectUrl(item.scryfallId) || remoteThumb;
    img.alt = item.name;
    img.loading = 'lazy';
    if (item.scryfallId) {
      getImageUrl(item.scryfallId, remoteThumb).then((url) => {
        if (url && url !== img.src) img.src = url;
      });
    }
    thumbBtn.appendChild(img);
    thumbBtn.addEventListener('click', () =>
      openImageDialog(item.name, item.imageUrl, item.scryfallId)
    );
    wrap.appendChild(thumbBtn);
  } else {
    const icon = document.createElement('div');
    icon.className = 'kind-icon';
    icon.innerHTML = sfIcon(item.kind);
    wrap.appendChild(icon);
  }

  const info = document.createElement('div');
  const nameEl = document.createElement('div');
  nameEl.className = 'prize-name';
  nameEl.textContent = item.name;
  info.appendChild(nameEl);

  const sub = document.createElement('div');
  sub.className = 'prize-sub';
  if (item.setCode) {
    const setSpan = document.createElement('span');
    setSpan.textContent = `${item.setCode}${item.collectorNumber ? ` #${item.collectorNumber}` : ''} · ${
      item.setName
    }`;
    sub.appendChild(setSpan);
  }
  if (item.kind === 'card' && item.condition && item.condition !== 'NM') {
    const condBadge = document.createElement('span');
    condBadge.className = `badge badge-condition${
      ['LP', 'PL', 'PO'].includes(item.condition) ? ' is-worn' : ''
    }`;
    condBadge.textContent = item.condition;
    sub.appendChild(condBadge);
  }
  if (item.kind === 'card' && item.reserved) {
    const rlBadge = document.createElement('span');
    rlBadge.className = 'badge badge-rl';
    rlBadge.textContent = 'RL';
    sub.appendChild(rlBadge);
  }
  const badge = document.createElement('span');
  if (item.priceSource === 'voucher') {
    badge.className = 'badge badge-voucher';
    badge.textContent = 'Vale tienda';
  } else if (item.priceSource === 'sealed') {
    badge.className = 'badge badge-sealed';
    badge.textContent = 'Sellado';
  } else if (item.priceSource === 'raffle') {
    badge.className = 'badge badge-raffle';
    badge.textContent = 'Stock / Sorteo';
  } else if (item.priceSource === 'manual') {
    badge.className = 'badge badge-manual';
    badge.textContent = 'Manual';
  } else if (item.priceSource === 'scryfall') {
    badge.className = 'badge badge-scryfall';
    badge.textContent = 'Scryfall';
  } else {
    badge.className = 'badge badge-missing';
    badge.textContent = 'Sin precio';
  }
  sub.appendChild(badge);

  if (item.kind === 'card') {
    const verBtn = document.createElement('button');
    verBtn.type = 'button';
    verBtn.className = 'btn-mini-link';
    verBtn.textContent = 'Edición';
    verBtn.title = `Cambiar versión de ${item.name}`;
    verBtn.addEventListener('click', () => {
      openVersionDialog(
        {
          id: item.scryfallId || '',
          name: item.name,
          setCode: item.setCode || '',
          setName: item.setName || '',
          collectorNumber: item.collectorNumber || '',
          releasedAt: item.releasedAt || '',
          reserved: !!item.reserved,
          printsSearchUri: item.printsSearchUri || '',
          imageSmall: item.imageSmall || '',
          imageNormal: item.imageUrl || item.imageSmall || '',
          prices: item.prices || { eur: null, eur_foil: null, usd: null, usd_foil: null },
        },
        {
          mode: 'edit-prize',
          prizeId: item.id,
          finish: item.finish || 'nonfoil',
          condition: item.condition || 'NM',
          place: item.place || '1º',
          qty: item.qty || 1,
          minPlayers: item.minPlayers || 0,
          manualPrice: item.priceSource === 'manual' ? item.unitPrice : null,
        }
      );
    });
    sub.appendChild(verBtn);
  }

  if (tiers.length > 1 && isUserAuthenticated()) {
    const moveSel = document.createElement('select');
    moveSel.className = 'tier-move-sel';
    moveSel.setAttribute('aria-label', `Mover ${item.name} de tramo`);
    for (const t of tiers) {
      moveSel.appendChild(
        new Option(t.minPlayers === 0 ? 'Base' : `≥${t.minPlayers}`, String(t.minPlayers))
      );
    }
    moveSel.value = String(item.minPlayers || 0);
    moveSel.addEventListener('change', () => {
      updatePrize(item.id, { minPlayers: Number(moveSel.value) || 0 });
    });
    sub.appendChild(moveSel);
  }

  info.appendChild(sub);
  wrap.appendChild(info);
  tdPrize.appendChild(wrap);
  tr.appendChild(tdPrize);

  // Place
  const tdPlace = document.createElement('td');
  const placeInput = document.createElement('input');
  placeInput.type = 'text';
  placeInput.className = 'row-input row-place';
  placeInput.setAttribute('list', 'place-options');
  placeInput.value = item.place || '';
  placeInput.setAttribute('aria-label', `Puesto para ${item.name}`);
  placeInput.addEventListener('change', () => updatePrize(item.id, { place: placeInput.value.trim() }));
  tdPlace.appendChild(placeInput);
  tr.appendChild(tdPlace);

  // Finish / Condition
  const tdFinish = document.createElement('td');
  if (item.kind === 'card') {
    const finishSel = document.createElement('select');
    finishSel.className = 'row-input row-finish-sel';
    finishSel.setAttribute('aria-label', `Acabado para ${item.name}`);
    finishSel.append(new Option('Normal', 'nonfoil'), new Option('Foil', 'foil'));
    finishSel.value = item.finish || 'nonfoil';
    finishSel.addEventListener('change', () =>
      updatePrize(item.id, { finish: finishSel.value, manualPrice: null })
    );
    tdFinish.appendChild(finishSel);

    const condSel = document.createElement('select');
    condSel.className = 'row-input row-condition';
    condSel.setAttribute('aria-label', `Estado de ${item.name}`);
    for (const [code] of CONDITIONS) condSel.append(new Option(code, code));
    condSel.value = item.condition || 'NM';
    condSel.addEventListener('change', () => updatePrize(item.id, { condition: condSel.value }));
    tdFinish.appendChild(condSel);
  } else {
    tdFinish.textContent = '—';
  }
  tr.appendChild(tdFinish);

  // Quantity
  const tdQty = document.createElement('td');
  const qtyWrap = document.createElement('div');
  qtyWrap.className = 'qty-control';
  const btnDec = document.createElement('button');
  btnDec.type = 'button';
  btnDec.textContent = '−';
  btnDec.setAttribute('aria-label', `Reducir cantidad de ${item.name}`);
  btnDec.addEventListener('click', () => updatePrize(item.id, { qty: Math.max(1, item.qty - 1) }));
  const qtySpan = document.createElement('span');
  qtySpan.textContent = String(item.qty);
  const btnInc = document.createElement('button');
  btnInc.type = 'button';
  btnInc.textContent = '+';
  btnInc.setAttribute('aria-label', `Aumentar cantidad de ${item.name}`);
  btnInc.addEventListener('click', () => updatePrize(item.id, { qty: item.qty + 1 }));
  qtyWrap.append(btnDec, qtySpan, btnInc);
  tdQty.appendChild(qtyWrap);
  if (item.placeMultiplier > 1) {
    const multNote = document.createElement('div');
    multNote.className = 'qty-mult-note';
    multNote.textContent = `×${item.placeMultiplier} (${item.totalQty} uds.)`;
    tdQty.appendChild(multNote);
  }
  tr.appendChild(tdQty);

  // Market unit price (read-only)
  const tdMarket = document.createElement('td');
  tdMarket.className = 'num market-cell';
  tdMarket.textContent =
    item.marketUnit > 0 ? formatMoney(item.marketUnit, result.currency) : '—';
  tr.appendChild(tdMarket);

  // Acquisition cost (editable) + reset button & diff % if manual
  const tdUnit = document.createElement('td');
  const priceWrap = document.createElement('div');
  priceWrap.className = 'price-edit-wrap';

  const priceInput = document.createElement('input');
  priceInput.type = 'number';
  priceInput.min = '0';
  priceInput.step = '0.01';
  priceInput.className = 'row-input row-price';
  priceInput.value = item.unitPrice.toFixed(2);
  if (item.kind === 'card' && item.marketUnit > 0) {
    priceInput.placeholder = item.marketUnit.toFixed(2);
  }
  priceInput.setAttribute('aria-label', `Coste de adquisición de ${item.name}`);
  priceInput.addEventListener('change', () => {
    const val = priceInput.value.trim();
    if (val === '' && item.kind === 'card') {
      updatePrize(item.id, { manualPrice: null });
    } else if (val === '' && item.kind === 'voucher') {
      updatePrize(item.id, { manualCost: null });
    } else {
      const parsed = Number(val.replace(',', '.'));
      const clean = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
      if (item.kind === 'voucher' || item.kind === 'sealed' || item.kind === 'raffle') {
        updatePrize(item.id, { manualCost: clean });
      } else {
        updatePrize(item.id, { manualPrice: clean });
      }
    }
  });
  priceWrap.appendChild(priceInput);

  if (item.kind === 'card' && item.priceSource === 'manual') {
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn-reset-price';
    resetBtn.title = 'Usar precio de mercado';
    resetBtn.setAttribute('aria-label', `Usar precio de mercado para ${item.name}`);
    resetBtn.textContent = '↺';
    resetBtn.addEventListener('click', () => updatePrize(item.id, { manualPrice: null }));
    priceWrap.appendChild(resetBtn);
  }
  tdUnit.appendChild(priceWrap);

  if (item.kind === 'card' && item.priceSource === 'manual' && item.marketUnit > 0) {
    const diffPct = ((item.unitPrice - item.marketUnit) / item.marketUnit) * 100;
    const diffSpan = document.createElement('div');
    diffSpan.className = `price-diff ${diffPct <= 0 ? 'is-save' : 'is-over'}`;
    diffSpan.textContent = `${diffPct > 0 ? '+' : ''}${diffPct.toFixed(0)}% vs mercado`;
    tdUnit.appendChild(diffSpan);
  }
  tr.appendChild(tdUnit);

  // Cost subtotal
  const tdSub = document.createElement('td');
  tdSub.className = 'num subtotal-cell';
  tdSub.textContent = formatMoney(item.lineTotal, result.currency);
  tr.appendChild(tdSub);

  if (state.profitMode === 'fixed-prizes') {
    const tdMargin = document.createElement('td');
    tdMargin.className = 'num';
    const marginInput = document.createElement('input');
    marginInput.type = 'number';
    marginInput.min = '0';
    marginInput.max = '99';
    marginInput.step = '1';
    marginInput.className = 'row-input row-margin';
    marginInput.value = String(item.marginPct ?? 0);
    marginInput.setAttribute('aria-label', `Margen (%) para ${item.name}`);
    marginInput.addEventListener('change', () => {
      const parsed = Number(String(marginInput.value).replace(',', '.'));
      const clamped = Number.isFinite(parsed) ? Math.min(99, Math.max(0, parsed)) : 0;
      updatePrize(item.id, { marginPct: clamped });
    });
    tdMargin.appendChild(marginInput);
    tr.appendChild(tdMargin);

    const tdContrib = document.createElement('td');
    tdContrib.className = 'num contrib-cell';
    tdContrib.textContent = formatMoney(item.prizeContribution ?? item.lineTotal, result.currency);
    tr.appendChild(tdContrib);
  }

  // Delete
  const tdDel = document.createElement('td');
  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'btn-icon';
  delBtn.textContent = '×';
  delBtn.title = `Eliminar ${item.name}`;
  delBtn.setAttribute('aria-label', `Eliminar ${item.name}`);
  delBtn.addEventListener('click', () => {
    state.prizes = state.prizes.filter((p) => p.id !== item.id);
    render();
  });
  tdDel.appendChild(delBtn);
  tr.appendChild(tdDel);

  return tr;
}

function renderPrizePanels(result) {
  const authed = isUserAuthenticated();
  const isFixedPrizes = state.profitMode === 'fixed-prizes';
  const cur = result.currency;
  const scenarios = authed && Array.isArray(result.tierScenarios) ? result.tierScenarios : [];
  const tiers = [
    { minPlayers: 0, scenario: null },
    ...scenarios.map((s) => ({ minPlayers: s.minPlayers, scenario: s })),
  ];

  els.prizePanels.textContent = '';

  for (const tier of tiers) {
    const mp = tier.minPlayers;
    const isConditional = mp > 0;
    const isActive = !isConditional || result.players >= mp;
    const items = result.prizeItems.filter((i) => (i.minPlayers || 0) === mp);
    const tierMarket = items.reduce((s, i) => s + (i.marketLineTotal || 0), 0);
    const tierCost = items.reduce((s, i) => s + (i.lineTotal || 0), 0);
    const tierContrib = items.reduce((s, i) => s + (i.prizeContribution ?? i.lineTotal ?? 0), 0);

    const panel = document.createElement('article');
    panel.className = 'tier-panel';
    panel.dataset.tier = String(mp);
    const isCollapsed = collapsedTierPanels.has(mp);
    if (isConditional && !isActive) panel.classList.add('is-inactive');
    if (activeTierTarget === mp) panel.classList.add('is-target');
    if (isCollapsed) panel.classList.add('is-collapsed');

    const head = document.createElement('div');
    head.className = 'tier-panel-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'tier-panel-title-wrap';
    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.className = 'tier-collapse-btn';
    collapseBtn.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
    collapseBtn.setAttribute('aria-label', isCollapsed ? `Expandir tramo ${isConditional ? `≥${mp}` : 'Base'}` : `Colapsar tramo ${isConditional ? `≥${mp}` : 'Base'}`);
    collapseBtn.innerHTML = '<svg class="collapse-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    collapseBtn.addEventListener('click', () => {
      if (collapsedTierPanels.has(mp)) collapsedTierPanels.delete(mp);
      else collapsedTierPanels.add(mp);
      renderPrizePanels(result);
    });
    const dot = document.createElement('span');
    dot.className = 'status-dot';
    dot.setAttribute('aria-hidden', 'true');
    const titleBox = document.createElement('div');
    const titleEl = document.createElement('h3');
    titleEl.className = 'tier-panel-title';
    titleEl.textContent = isConditional ? `A partir de ${mp} jugadores` : 'Premios base';
    const subEl = document.createElement('span');
    subEl.className = 'tier-panel-sub';
    subEl.textContent = isConditional
      ? isActive
        ? `Activo · ${Math.ceil(mp / 4)} mesas`
        : `Faltan ${mp - result.players} jug. (${Math.ceil(mp / 4)} mesas)`
      : `Siempre incluidos · base ${result.basePlayers} jug. (${Math.ceil(result.basePlayers / 4)} mesas)`;
    titleBox.append(titleEl, subEl);

    if (isConditional && tier.scenario) {
      const s = tier.scenario;
      const cov = document.createElement('div');
      cov.className = 'tier-panel-coverage';
      const covBadge = document.createElement('span');
      if (s.isCovered) {
        covBadge.className = 'badge badge-covered';
        covBadge.textContent = `Cubierto con ${formatMoney(result.entryFee, cur)}`;
      } else if (s.coversTotalCost) {
        covBadge.className = 'badge badge-surcharge';
        covBadge.textContent = 'Reduce margen';
      } else {
        covBadge.className = 'badge badge-uncovered';
        covBadge.textContent = 'No cubierto';
      }
      const covText = document.createElement('span');
      covText.textContent = `${s.prevPlayers}→${s.minPlayers} jug. (+${s.deltaPlayers}): +${formatMoney(
        s.incrementalRevenue,
        cur
      )} disp. · beneficio en ${s.minPlayers}: ${formatMoney(s.netProfit, cur)}`;
      cov.append(covBadge, covText);
      titleBox.appendChild(cov);
    }
    titleWrap.append(collapseBtn, dot, titleBox);

    const actions = document.createElement('div');
    actions.className = 'tier-panel-actions';

    const stats = document.createElement('span');
    stats.className = 'tier-panel-stats';
    if (isConditional && tier.scenario) {
      const bal = tier.scenario.incrementalBalance;
      stats.innerHTML = `+<strong>${formatMoney(
        tier.scenario.addedCost ?? tierCost,
        cur
      )}</strong> · saldo tramo <strong class="${bal >= 0 ? 'is-save' : 'is-over'}">${
        bal >= 0 ? '+' : ''
      }${formatMoney(bal, cur)}</strong>`;
    } else if (items.length > 0) {
      stats.innerHTML = `Coste <strong>${formatMoney(tierCost, cur)}</strong> · PVP <strong>${formatMoney(
        tierMarket,
        cur
      )}</strong>`;
    }
    if (stats.textContent) actions.appendChild(stats);

    if (isConditional && authed && state.profitMode === 'entry') {
      const copyPrevBtn = document.createElement('button');
      copyPrevBtn.type = 'button';
      copyPrevBtn.className = 'mac-btn mac-btn-secondary mac-btn-sm btn-copy-prev-tier';
      copyPrevBtn.dataset.copyTier = String(mp);
      copyPrevBtn.textContent = 'Copiar tramo anterior';
      copyPrevBtn.addEventListener('click', () => {
        const nextPrizes = copyTierPrizes(state.prizes, mp, {
          tierTargets: state.tierTargets,
          idFactory: makeId,
        });
        if (nextPrizes.length === state.prizes.length) {
          showToast('El tramo anterior no tiene premios para copiar.');
          return;
        }
        state.prizes = nextPrizes;
        render();
        showToast(`Premios copiados al tramo ≥${mp}.`);
      });
      actions.appendChild(copyPrevBtn);
    }

    if (isConditional) {
      const isSimHere = simulatedPlayers === mp;
      const simBtn = document.createElement('button');
      simBtn.type = 'button';
      simBtn.className = `mac-btn ${isSimHere ? 'mac-btn-primary' : 'mac-btn-secondary'} mac-btn-sm`;
      simBtn.textContent = isSimHere ? 'Volver a Base' : `Simular ${mp}`;
      simBtn.addEventListener('click', () => {
        simulatedPlayers = simulatedPlayers === mp ? null : mp;
        render();
      });
      actions.appendChild(simBtn);
    }

    if (authed) {
      const addHereBtn = document.createElement('button');
      addHereBtn.type = 'button';
      addHereBtn.className = `mac-btn ${
        activeTierTarget === mp ? 'mac-btn-primary' : 'mac-btn-secondary'
      } mac-btn-sm`;
      addHereBtn.textContent = '+ Añadir aquí';
      addHereBtn.addEventListener('click', () => {
        activeTierTarget = mp;
        render();
        els.composerCard?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
      actions.appendChild(addHereBtn);
    }

    if (isConditional) {
      const delTierBtn = document.createElement('button');
      delTierBtn.type = 'button';
      delTierBtn.className = 'btn-icon';
      delTierBtn.textContent = '×';
      delTierBtn.title = `Eliminar tramo ≥${mp} (mueve premios a Base)`;
      delTierBtn.setAttribute('aria-label', `Eliminar tramo de ${mp} jugadores`);
      delTierBtn.addEventListener('click', () => {
        const moved = state.prizes.filter((p) => Number(p.minPlayers) === mp).length;
        state.prizes = state.prizes.map((p) =>
          Number(p.minPlayers) === mp ? { ...p, minPlayers: 0 } : p
        );
        state.tierTargets = (state.tierTargets || []).filter((t) => t !== mp);
        if (activeTierTarget === mp) activeTierTarget = 0;
        render();
        showToast(
          moved > 0
            ? `Tramo ≥${mp} eliminado (${moved} premio${moved === 1 ? '' : 's'} movido${moved === 1 ? '' : 's'} a Base).`
            : `Tramo ≥${mp} eliminado.`
        );
      });
      actions.appendChild(delTierBtn);
    }

    head.append(titleWrap, actions);
    panel.appendChild(head);

    if (!isCollapsed) {
      if (items.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'tier-panel-empty';
        empty.textContent = 'Sin premios en este tramo';
        panel.appendChild(empty);
      } else {
        const wrap = document.createElement('div');
        wrap.className = 'table-wrap';
        const table = document.createElement('table');
        table.className = 'prize-table';
        const thead = document.createElement('thead');
        thead.innerHTML = isFixedPrizes
          ? '<tr><th>Premio</th><th>Puesto</th><th>Estado</th><th>Cant.</th><th class="num">Mercado</th><th class="num">Coste</th><th class="num">Subtotal</th><th class="num">Margen (%)</th><th class="num">Aportación</th><th></th></tr>'
          : '<tr><th>Premio</th><th>Puesto</th><th>Estado</th><th>Cant.</th><th class="num">Mercado</th><th class="num">Coste</th><th class="num">Subtotal</th><th></th></tr>';
        const tbody = document.createElement('tbody');
        for (const item of items) tbody.appendChild(buildPrizeRow(item, result, tiers));
        table.append(thead, tbody);
        wrap.appendChild(table);
        panel.appendChild(wrap);

        const foot = document.createElement('div');
        foot.className = 'tier-panel-foot';
        foot.innerHTML = isFixedPrizes
          ? `<span>Subtotal mercado <strong>${formatMoney(
              tierMarket,
              cur
            )}</strong></span><span>Subtotal coste <strong>${formatMoney(
              tierCost,
              cur
            )}</strong></span><span>Subtotal aportación <strong>${formatMoney(
              tierContrib,
              cur
            )}</strong></span>`
          : `<span>Subtotal mercado <strong>${formatMoney(
              tierMarket,
              cur
            )}</strong></span><span>Subtotal coste <strong>${formatMoney(tierCost, cur)}</strong></span>`;
        panel.appendChild(foot);
      }
    }

    els.prizePanels.appendChild(panel);
  }

  // Grand totals bar
  const hasItems = result.prizeItems.length > 0;
  els.prizeGrandTotals.classList.toggle('hidden', !hasItems);
  els.grandPlayersLabel.textContent = String(result.players);
  els.tfootMarket.textContent = formatMoney(result.prizeMarketTotal, cur);
  els.tfootCost.textContent = formatMoney(result.prizeTotal, cur);
  if (Math.abs(result.acquisitionSavings) < 0.01) {
    els.tfootSavings.textContent = '—';
    els.tfootSavings.className = '';
  } else if (result.acquisitionSavings > 0) {
    els.tfootSavings.textContent = `Ahorro ${formatMoney(result.acquisitionSavings, cur)}`;
    els.tfootSavings.className = 'is-save';
  } else {
    els.tfootSavings.textContent = `Sobrecoste ${formatMoney(Math.abs(result.acquisitionSavings), cur)}`;
    els.tfootSavings.className = 'is-over';
  }
}

function updatePrize(id, patch) {
  state.prizes = state.prizes.map((p) => (p.id === id ? { ...p, ...patch } : p));
  render();
}

function renderProfitAdvice(result) {
  const adv = result.profitAdvice;
  lastProfitAdvice = adv;
  const show = !!adv && adv.severity !== 'ok';
  els.profitAdviceBanner.classList.toggle('hidden', !show);
  if (!show) return;
  els.profitAdviceBanner.classList.toggle('is-unrealistic', adv.severity === 'unrealistic');
  els.profitAdviceMsg.textContent = adv.message;
  els.profitAdviceSlots.textContent = '';
  for (const s of adv.suggestedSlots) {
    const chip = document.createElement('span');
    chip.className = 'sens-chip';
    chip.textContent = `${s.place} (${s.count}× ~${formatMoney(s.unitMarket, result.currency)})`;
    els.profitAdviceSlots.appendChild(chip);
  }
}

function renderVoucherSimulator(result) {
  if (!els.voucherSimCard) return;
  els.voucherSimCard.classList.remove('hidden');

  // Keep collapse UI synced
  els.vsimBody?.classList.toggle('hidden', vsimCollapsed);
  els.voucherSimCard.classList.toggle('is-collapsed', vsimCollapsed);
  els.btnToggleVsim?.setAttribute('aria-expanded', vsimCollapsed ? 'false' : 'true');

  els.prizePanelsBody?.classList.toggle('hidden', tiersSectionCollapsed);
  const panelsSection = $('prize-panels-section');
  panelsSection?.classList.toggle('is-collapsed', tiersSectionCollapsed);
  els.btnToggleTiersSection?.setAttribute('aria-expanded', tiersSectionCollapsed ? 'false' : 'true');

  const { eq } = computeCreditEquilibrium(result.entryFee);
  const sim = eq.sim;
  const storeMarginPct = eq.storeMarginPct;
  lastVoucherSim = { sim, storeMarginPct, eq };

  if (els.vsimAutoPool) {
    els.vsimAutoPool.textContent = formatMoney(sim.poolFaceValue, result.currency);
  }
  if (els.vsimPoolNote) {
    els.vsimPoolNote.textContent = `Bote (${eq.distributePct}%): ${formatMoney(
      sim.grossPoolFace,
      result.currency
    )} − No-vale: ${formatMoney(sim.nonVoucherMarketTotal, result.currency)}`;
  }
  if (els.vsimAlert) {
    const alerts = [];
    if (eq.reason === 'zero_store_margin') {
      alerts.push(
        'Con margen de tienda 0%, entregar el 100% recaudado en crédito no genera beneficio. Sube el margen de tienda (> 0%) para cubrir tu beneficio objetivo.'
      );
    } else if (eq.reason === 'pot_exceeds_margin') {
      alerts.push(
        `Con un ${eq.distributePct}% a repartir y margen de tienda del ${storeMarginPct}%, el bote supera lo cubierto por el margen. Baja el % a repartir o sube el margen de tienda.`
      );
    } else if (eq.reason === 'margin_exceeds_cap') {
      alerts.push(
        `El % de margen pedido supera el máximo alcanzable con un margen de tienda del ${storeMarginPct}% (máximo ~${eq.maxProfitPct.toFixed(1)}%). Baja el % de margen o sube el margen de tienda.`
      );
    } else if (eq.reason === 'zero_fixed_cost') {
      alerts.push(
        'Sin gastos fijos ni otros premios, el % de beneficio lo determina únicamente tu margen de tienda. Añade gastos fijos o cambia a Beneficio fijo para resolver la entrada exacta.'
      );
    }
    if (sim.isPoolExhausted) {
      const excessText =
        sim.poolExcess > 0.005
          ? ` (exceso de ${formatMoney(sim.poolExcess, result.currency)})`
          : '';
      alerts.push(
        `Los premios no-vale seleccionados (${formatMoney(
          sim.nonVoucherMarketTotal,
          result.currency
        )} PVP) igualan o superan el bote asignado (${formatMoney(
          sim.grossPoolFace,
          result.currency
        )})${excessText}. El crédito disponible queda en 0.`
      );
    }
    els.vsimAlert.textContent = alerts.join(' · ');
    els.vsimAlert.classList.toggle('hidden', alerts.length === 0);
  }
  const isFixedPrizes = state.profitMode === 'fixed-prizes';
  const showClearAuto = isUserAuthenticated() && creditAutoApplied && !isFixedPrizes;
  els.btnClearAutoVouchers?.classList.toggle('hidden', !showClearAuto);
  if (els.btnApplyVouchers) {
    if (isFixedPrizes) {
      els.btnApplyVouchers.textContent = 'Añadir vales al torneo';
      els.btnApplyVouchers.classList.remove('is-auto-active');
      els.btnApplyVouchers.setAttribute('aria-pressed', 'false');
    } else if (creditAutoApplied) {
      els.btnApplyVouchers.textContent = 'Actualizar vales automáticos';
      els.btnApplyVouchers.classList.add('is-auto-active');
      els.btnApplyVouchers.setAttribute('aria-pressed', 'true');
    } else {
      els.btnApplyVouchers.textContent = 'Aplicar vales al torneo';
      els.btnApplyVouchers.classList.remove('is-auto-active');
      els.btnApplyVouchers.setAttribute('aria-pressed', 'false');
    }
  }

  if (els.vsimCollapsedSummary) {
    els.vsimCollapsedSummary.textContent = `Bote ${formatMoney(sim.allocatedFace, result.currency)} · ${vsimCustomShares.length} puestos`;
  }

  const pctSum = Math.round(
    vsimCustomShares.reduce((s, r) => s + (Number(r.sharePct) || 0), 0) * 10
  ) / 10;
  const isBalanced = Math.abs(pctSum - 100) < 0.2;
  if (els.vsimPctTotalBadge) {
    els.vsimPctTotalBadge.textContent = isBalanced
      ? `Suma %: ${pctSum}%`
      : `Suma %: ${pctSum}% (se normaliza al 100%)`;
    els.vsimPctTotalBadge.className = `badge ${isBalanced ? 'badge-covered' : 'badge-surcharge'}`;
  }
  els.btnVsimNormalize?.classList.toggle('hidden', isBalanced || vsimCustomShares.length === 0);

  els.vsimSummary.textContent = '';
  const makeChip = (label, val, cls = '') => {
    const d = document.createElement('div');
    d.className = `payout-chip${cls ? ` tone-${cls}` : ''}`;
    const s = document.createElement('span');
    s.textContent = label;
    const st = document.createElement('strong');
    st.textContent = val;
    d.append(s, st);
    return d;
  };
  els.vsimSummary.append(
    makeChip('Bote vales (PVP)', formatMoney(sim.allocatedFace, result.currency)),
    makeChip('Coste real tienda', formatMoney(sim.storeRealCost, result.currency)),
    makeChip(
      'Beneficio neto real',
      `${formatMoney(sim.storeNetProfit, result.currency)} (${sim.storeMarginOnRevenuePct.toFixed(0)}%)`,
      sim.storeNetProfit >= 0 ? 'pos' : 'neg'
    ),
    makeChip('RTP percibido', `${sim.playerReturnPct.toFixed(1)}%`)
  );

  els.vsimTbody.textContent = '';
  vsimCustomShares.forEach((shareRow, idx) => {
    const calcRow = sim.rows[idx] || {
      place: shareRow.place,
      recipients: shareRow.recipients,
      sharePct: 0,
      perPlayerFace: 0,
      totalFace: 0,
      totalCost: 0,
      netVsEntry: -result.entryFee,
    };
    const tr = document.createElement('tr');

    // Editable place label
    const tdPlace = document.createElement('td');
    const placeInp = document.createElement('input');
    placeInp.type = 'text';
    placeInp.className = 'row-input vsim-place-inp';
    placeInp.setAttribute('list', 'place-options');
    placeInp.value = shareRow.place;
    placeInp.setAttribute('aria-label', `Puesto fila ${idx + 1}`);
    placeInp.addEventListener('change', () => {
      const nextPlace = placeInp.value.trim() || `${idx + 1}º`;
      shareRow.place = nextPlace;
      const mult = getPlaceMultiplier(nextPlace, state.players);
      if (mult >= 1) shareRow.recipients = mult;
      els.vsimPreset.value = 'custom';
      render();
    });
    tdPlace.appendChild(placeInp);

    // Editable recipients
    const tdRec = document.createElement('td');
    tdRec.className = 'num';
    const recInp = document.createElement('input');
    recInp.type = 'number';
    recInp.min = '1';
    recInp.max = '500';
    recInp.step = '1';
    recInp.className = 'row-input vsim-rec-inp';
    recInp.value = String(shareRow.recipients);
    recInp.setAttribute('aria-label', `Número de jugadores para ${shareRow.place}`);
    recInp.addEventListener('change', () => {
      shareRow.recipients = Math.max(1, Math.floor(Number(recInp.value) || 1));
      els.vsimPreset.value = 'custom';
      render();
    });
    tdRec.appendChild(recInp);

    // Editable % share
    const tdPct = document.createElement('td');
    tdPct.className = 'num';
    const pctInp = document.createElement('input');
    pctInp.type = 'number';
    pctInp.min = '0';
    pctInp.step = '1';
    pctInp.className = 'row-input vsim-pct-inp';
    pctInp.value = String(shareRow.sharePct);
    pctInp.setAttribute('aria-label', `Porcentaje para ${shareRow.place}`);
    pctInp.addEventListener('change', () => {
      shareRow.sharePct = Math.max(0, Number(pctInp.value) || 0);
      els.vsimPreset.value = 'custom';
      render();
    });
    tdPct.appendChild(pctInp);

    const tdPer = document.createElement('td');
    tdPer.className = 'num';
    tdPer.textContent = formatMoney(calcRow.perPlayerFace, result.currency);
    const tdTot = document.createElement('td');
    tdTot.className = 'num';
    tdTot.textContent = formatMoney(calcRow.totalFace, result.currency);
    const tdCost = document.createElement('td');
    tdCost.className = 'num';
    tdCost.textContent = formatMoney(calcRow.totalCost, result.currency);
    const tdNet = document.createElement('td');
    tdNet.className = `num ${calcRow.netVsEntry >= 0 ? 'is-save' : 'is-over'}`;
    tdNet.textContent = `${calcRow.netVsEntry >= 0 ? '+' : ''}${formatMoney(calcRow.netVsEntry, result.currency)}`;

    const tdDel = document.createElement('td');
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-icon';
    delBtn.textContent = '×';
    delBtn.title = `Eliminar puesto ${shareRow.place}`;
    delBtn.setAttribute('aria-label', `Eliminar puesto ${shareRow.place}`);
    delBtn.disabled = vsimCustomShares.length <= 1;
    delBtn.addEventListener('click', () => {
      if (vsimCustomShares.length <= 1) return;
      vsimCustomShares.splice(idx, 1);
      els.vsimPreset.value = 'custom';
      render();
    });
    tdDel.appendChild(delBtn);

    tr.append(tdPlace, tdRec, tdPct, tdPer, tdTot, tdCost, tdNet, tdDel);
    els.vsimTbody.appendChild(tr);
  });

  const poolModeText = `Bote (${eq.distributePct}% − no-vale): ${formatMoney(sim.poolFaceValue, result.currency)}`;
  els.vsimRemainder.textContent =
    sim.remainderFace > 0.005
      ? `${poolModeText} · Sobrante por redondeo: ${formatMoney(sim.remainderFace, result.currency)}`
      : `${poolModeText} · Sin sobrante por redondeo`;
  els.btnApplyVouchers.disabled = sim.rows.every((r) => r.perPlayerFace <= 0);
}

function applySlopeToState(entryFee, revenueAtPlayers, cost) {
  if (state.profitMode === 'fixed') {
    state.targetProfit = Math.max(0, Math.round(revenueAtPlayers - cost));
  } else if (state.profitMode === 'percent') {
    if (cost > 0) state.targetProfitPct = Math.max(0, Math.round((revenueAtPlayers / cost - 1) * 100));
  } else if (state.profitMode === 'entry') {
    state.fixedEntryFee = Math.max(0, Math.round(entryFee * 2) / 2);
  }
}

// --- Format Example Prize Lists (100% / 85% / 75%, +20% old/RL) ---

function getExamplePoolCards() {
  const meta = getFormatMeta(state.format);
  const fallbackList = meta.matchMode === 'pod4' ? OFFLINE_COMMANDER_STAPLES : OFFLINE_1V1_STAPLES;
  const baseNormal = exampleNormalPool.length
    ? exampleNormalPool
    : fallbackList.filter((c) => !c.reserved);
  const baseRl = exampleRlPool.length
    ? exampleRlPool
    : meta.hasReservedList
      ? fallbackList.filter((c) => c.reserved)
      : [];
  const combined = meta.hasReservedList && exampleIncludeRl ? [...baseNormal, ...baseRl] : [...baseNormal];
  return combined.map((c) => {
    const ov = exampleCardOverrides.get(c.name.toLowerCase());
    return ov || c;
  });
}

function getExampleCedhPoolCards() {
  const source = exampleCedhPool.length ? exampleCedhPool : OFFLINE_COMMANDER_STAPLES;
  return source.map((c) => {
    const ov = exampleCardOverrides.get(c.name.toLowerCase());
    return ov || c;
  });
}

async function ensureExamplePoolsLoaded() {
  const cur = state.currency === 'usd' ? 'usd' : 'eur';
  const meta = getFormatMeta(state.format);
  const cacheKey = `${meta.id}:${cur}`;
  if (examplePoolsCache.has(cacheKey)) {
    const cached = examplePoolsCache.get(cacheKey);
    exampleNormalPool = cached.normalCards;
    exampleRlPool = cached.rlCards;
    exampleCedhPool = cached.cedhCards;
    examplePoolsLoadedFor = cacheKey;
    return;
  }
  if (examplePoolsLoading || examplePoolsLoadedFor === cacheKey) return;
  examplePoolsLoading = true;
  if (els.examplePoolStatus) {
    els.examplePoolStatus.textContent = 'Actualizando precios de mercado…';
    els.examplePoolStatus.classList.remove('hidden');
  }
  try {
    const fetchOne = async (qBase) => {
      try {
        const res = await scryfallSearchPage(
          { q: `${qBase} prefer:${cur}-low`, order: 'edhrec', unique: 'cards' },
          1
        );
        return res.cards;
      } catch (err) {
        if (err.status === 400) {
          const res = await scryfallSearchPage({ q: qBase, order: 'edhrec', unique: 'cards' }, 1);
          return res.cards;
        }
        throw err;
      }
    };
    const fmtClause = meta.scryfallQuery ? `${meta.scryfallQuery} ` : '';
    const minP = meta.minStaplePrice > 0 ? meta.minStaplePrice : 1;
    let normalCards = [];
    let rlCards = [];
    let cedhCards = [];
    if (meta.id === 'commander') {
      const cedhChunks = [];
      for (let i = 0; i < CEDH_TOP_STAPLE_NAMES.length; i += 30) {
        cedhChunks.push(CEDH_TOP_STAPLE_NAMES.slice(i, i + 30));
      }
      const [norm, rl, ...cedhParts] = await Promise.all([
        fetchOne(`${fmtClause}game:paper -t:basic -st:memorabilia -is:reserved ${cur}>=${minP}`),
        fetchOne(`${fmtClause}game:paper -st:memorabilia is:reserved ${cur}>=5`),
        ...cedhChunks.map((chunk) =>
          fetchOne(`(${chunk.map((n) => `!"${n}"`).join(' or ')}) game:paper -st:memorabilia`)
        ),
      ]);
      normalCards = norm;
      rlCards = rl;
      cedhCards = cedhParts.flat();
    } else if (MTGTOP8_FORMATS[meta.id]) {
      const metaData = await ensureMetaStaplesLoaded(meta.id);
      const topNames = metaData ? getTopMetaNames(metaData.map, 75) : [];
      const metaChunks = [];
      for (let i = 0; i < topNames.length; i += 25) {
        metaChunks.push(topNames.slice(i, i + 25));
      }
      const tasks = [
        ...metaChunks.map((chunk) =>
          fetchOne(
            `(${chunk.map((n) => `!"${n.replace(/"/g, '')}"`).join(' or ')}) ${fmtClause}game:paper -st:memorabilia`
          ).catch(() => [])
        ),
        fetchOne(`${fmtClause}game:paper -t:basic -st:memorabilia -is:reserved ${cur}>=${minP}`),
      ];
      if (meta.hasReservedList) {
        tasks.push(fetchOne(`${fmtClause}game:paper -st:memorabilia is:reserved ${cur}>=5`));
      }
      const results = await Promise.all(tasks);
      const rlIdx = meta.hasReservedList ? results.length - 1 : -1;
      const seen = new Set();
      for (let i = 0; i < results.length; i += 1) {
        if (i === rlIdx) continue;
        for (const card of results[i] || []) {
          const key = String(card?.name || '').trim().toLowerCase();
          if (!key || seen.has(key)) continue;
          seen.add(key);
          normalCards.push(card);
        }
      }
      rlCards = rlIdx >= 0 ? results[rlIdx] || [] : [];
    } else {
      const tasks = [
        fetchOne(`${fmtClause}game:paper -t:basic -st:memorabilia -is:reserved ${cur}>=${minP}`),
      ];
      if (meta.hasReservedList) {
        tasks.push(fetchOne(`${fmtClause}game:paper -st:memorabilia is:reserved ${cur}>=5`));
      }
      const results = await Promise.all(tasks);
      normalCards = results[0] || [];
      rlCards = results[1] || [];
    }
    exampleNormalPool = normalCards;
    exampleRlPool = rlCards;
    exampleCedhPool = cedhCards;
    examplePoolsLoadedFor = cacheKey;
    examplePoolsCache.set(cacheKey, { normalCards, rlCards, cedhCards });
    if (els.examplePoolStatus) {
      const metaEntry = MTGTOP8_FORMATS[meta.id] ? liveMetaStaplesByFormat.get(meta.id) : null;
      if (metaEntry?.source === 'mtgtop8') {
        els.examplePoolStatus.textContent = 'Metajuego MTGTop8 · precios Scryfall';
        els.examplePoolStatus.classList.remove('hidden');
      } else {
        els.examplePoolStatus.textContent = '';
        els.examplePoolStatus.classList.add('hidden');
      }
    }
    renderExampleStapleLists(calcTournament(getCalcInput()));
  } catch {
    if (els.examplePoolStatus) {
      els.examplePoolStatus.textContent = '';
      els.examplePoolStatus.classList.add('hidden');
    }
  } finally {
    examplePoolsLoading = false;
  }
}

function renderExampleStapleLists(result) {
  const authed = isUserAuthenticated();
  const show = authed && state.profitMode === 'entry';
  els.stapleListsCard.classList.toggle('hidden', !show);
  if (!show) return;

  const cur = result.currency;
  const baseRevenue = state.players * result.entryFee;

  document.querySelectorAll('[data-example-pct]').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.examplePct) === exampleBudgetPct);
  });
  els.toggleExampleRl.checked = exampleIncludeRl;
  setExampleDestLabel();

  const built = buildFormatExampleLists({
    format: state.format,
    cards: getExamplePoolCards(),
    cedhCards: getExampleCedhPoolCards(),
    metaMap: liveMetaStaplesByFormat.get(state.format)?.map || null,
    revenue: baseRevenue,
    players: state.players,
    entryFee: result.entryFee,
    budgetPct: exampleBudgetPct,
    includeReserved: exampleIncludeRl,
    extraCosts: result.extraCosts,
    limitedMaterialTotal: result.baseLimitedMaterialTotal || 0,
    currency: cur,
    variantSeed: exampleVariantSeed,
  });
  lastExampleLists = built;

  els.exampleBudgetLabel.textContent = `Presupuesto de premios (${exampleBudgetPct}%): ${formatMoney(
    built.targetBudget,
    cur
  )} sobre ${formatMoney(baseRevenue, cur)} (${state.players} jug.)`;

  els.exampleListsGrid.textContent = '';
  for (const list of built.lists) {
    const cardEl = document.createElement('article');
    cardEl.className = `example-list-card${list.isCedh ? ' is-cedh' : ''}`;
    cardEl.dataset.listId = list.id;

    const head = document.createElement('div');
    head.className = 'example-list-head';
    const headTop = document.createElement('div');
    headTop.className = 'example-head-top';
    const h3 = document.createElement('h3');
    h3.textContent = list.name;
    headTop.appendChild(h3);
    if (list.isCedh) {
      const cBadge = document.createElement('span');
      cBadge.className = 'badge badge-scryfall';
      cBadge.textContent = 'Meta cEDH';
      headTop.appendChild(cBadge);
    }
    const sub = document.createElement('span');
    sub.textContent = list.subtitle;
    head.append(headTop, sub);
    cardEl.appendChild(head);

    if (!list.items.length) {
      const emp = document.createElement('div');
      emp.className = 'example-empty-msg';
      emp.textContent = 'Presupuesto insuficiente para cubrir cartas de este reparto.';
      cardEl.appendChild(emp);
    } else {
      const ul = document.createElement('ul');
      ul.className = 'example-items';
      for (const item of list.items) {
        const li = document.createElement('li');
        li.className = 'example-item-row';

        if (item.card.imageSmall || item.card.imageNormal) {
          const img = document.createElement('img');
          img.className = 'example-thumb';
          img.src = getCachedObjectUrl(item.card.id) || item.card.imageSmall || item.card.imageNormal;
          img.alt = item.card.name;
          img.loading = 'lazy';
          img.addEventListener('click', () =>
            openImageDialog(item.card.name, item.card.imageNormal || item.card.imageSmall, item.card.id)
          );
          li.appendChild(img);
        } else {
          const ph = document.createElement('div');
          ph.className = 'kind-icon';
          ph.innerHTML = sfIcon('star');
          li.appendChild(ph);
        }

        const main = document.createElement('div');
        main.className = 'example-item-main';
        const title = document.createElement('div');
        title.className = 'example-item-title';
        title.textContent = item.card.name;
        title.title = item.card.name;

        const meta = document.createElement('div');
        meta.className = 'example-item-sub';
        const placeTag = document.createElement('span');
        placeTag.textContent = `${item.place}${item.totalQty > 1 ? ` (×${item.totalQty})` : ''}`;
        meta.appendChild(placeTag);

        const setTag = document.createElement('span');
        setTag.textContent = item.card.setCode || '—';
        meta.appendChild(setTag);

        if (item.metaPct > 0) {
          const mBadge = document.createElement('span');
          mBadge.className = 'badge badge-salt';
          mBadge.title = `Presente en el ${item.metaPct.toFixed(1)}% de mazos en MTGTop8`;
          mBadge.textContent = `Meta ${item.metaPct.toFixed(0)}%`;
          meta.appendChild(mBadge);
        }

        if (item.hasSurcharge) {
          const sBadge = document.createElement('span');
          sBadge.className = `badge ${item.isReserved ? 'badge-rl' : 'badge-surcharge'}`;
          sBadge.textContent = item.isReserved ? 'RL +20%' : '≤2003 +20%';
          meta.appendChild(sBadge);
        }

        const edBtn = document.createElement('button');
        edBtn.type = 'button';
        edBtn.className = 'btn-mini-link';
        edBtn.textContent = 'Edición';
        edBtn.addEventListener('click', () => {
          openVersionDialog(item.card, {
            mode: 'edit-example',
            place: item.place,
            qty: item.qty,
            minPlayers: activeTierTarget,
          });
        });
        meta.appendChild(edBtn);

        main.append(title, meta);
        li.appendChild(main);

        const right = document.createElement('div');
        right.className = 'example-item-right';
        if (item.metaPct > 0) {
          const mBadge = document.createElement('span');
          mBadge.className = 'badge badge-salt';
          mBadge.title = `Presente en el ${item.metaPct.toFixed(1)}% de mazos en MTGTop8`;
          mBadge.textContent = `Meta ${item.metaPct.toFixed(0)}%`;
          meta.appendChild(mBadge);
        }

        if (item.hasSurcharge) {
          const strike = document.createElement('span');
          strike.className = 'strike-price';
          strike.textContent = formatMoney(item.marketLineTotal, cur);
          right.appendChild(strike);
        }
        const eff = document.createElement('strong');
        eff.textContent = formatMoney(item.effectiveLineTotal, cur);
        right.appendChild(eff);
        li.appendChild(right);

        ul.appendChild(li);
      }
      cardEl.appendChild(ul);
    }

    const foot = document.createElement('div');
    foot.className = 'example-list-foot';
    const totals = document.createElement('div');
    totals.className = 'example-totals-grid';
    totals.innerHTML = `
      <span>PVP pub.: <strong>${formatMoney(list.totalMarket, cur)}</strong></span>
      <span>Coste c/+20%: <strong>${formatMoney(list.totalEffectiveCost, cur)}</strong></span>
      <span>Recargo: <strong>${formatMoney(list.surchargeTotal, cur)}</strong></span>
      <span>Neto tienda: <strong class="${list.storeNetProfit >= 0 ? 'is-save' : 'is-over'}">${formatMoney(
        list.storeNetProfit,
        cur
      )}</strong></span>
    `;
    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'mac-btn mac-btn-primary mac-btn-sm';
    applyBtn.disabled = !list.items.length;
    applyBtn.textContent = `Aplicar lista a ${tierDestLabel()}`;
    applyBtn.addEventListener('click', () => applyExampleList(list));
    foot.append(totals, applyBtn);
    cardEl.appendChild(foot);

    els.exampleListsGrid.appendChild(cardEl);
  }
}

function applyExampleList(list) {
  if (!list || !list.items.length) return;
  const target = activeTierTarget;
  creditAutoApplied = false;
  // Replace only previous example-list items inside the active destination panel.
  state.prizes = state.prizes.filter((p) => !(p.fromExampleList && (Number(p.minPlayers) || 0) === target));
  for (const item of list.items) {
    pushCardPrize(item.card, {
      finish: 'nonfoil',
      condition: 'NM',
      place: item.place,
      qty: item.qty,
      minPlayers: target,
      fromExampleList: true,
      manualPrice: item.hasSurcharge ? item.effectiveUnit : null,
    });
  }
  render();
  showToast(`Lista «${list.name}» aplicada a ${tierDestLabel(target)}.`);
}

function render() {
  const eq = syncCreditAutoPrizes();
  saveState();
  syncControlsFromState();
  const calcOverrides =
    eq && state.profitMode !== 'fixed-prizes'
      ? { lockedEntryFee: eq.entryFee, lockedRawEntryFee: eq.rawEntryFee }
      : {};
  const result = calcTournament(getCalcInput(calcOverrides));
  syncTierTargets(result);
  renderSummary(result);
  if (isUserAuthenticated()) {
    renderProfitAdvice(result);
    renderExampleStapleLists(result);
    renderPrizePanels(result);
  } else {
    els.profitAdviceBanner?.classList.add('hidden');
    els.stapleListsCard?.classList.add('hidden');
    if (state.profitMode === 'fixed-prizes') {
      renderPrizePanels(result);
    } else {
      els.prizePanels.textContent = '';
      els.prizeGrandTotals?.classList.add('hidden');
    }
  }
  const allowChartSlopeEdit = state.profitMode !== 'fixed-prizes';
  renderBreakEvenChart(els.breakevenChart, {
    totalCost: result.totalCost,
    prizeTotal: result.prizeTotal,
    extraCosts: result.extraCosts,
    entryFee: result.entryFee,
    players: result.players,
    breakEvenPlayers: result.breakEvenPlayers,
    currency: result.currency,
    prizeItems: result.prizeItems,
    tierCutoffs: result.tierCutoffs,
    limitedMaterialPerPlayer: result.limitedMaterialPerPlayer || 0,
    onPreviewSlope: allowChartSlopeEdit
      ? ({ entryFee, revenueAtPlayers }) => {
          applySlopeToState(entryFee, revenueAtPlayers, result.baseTotalCost);
          syncControlsFromState();
          renderSummary(calcTournament(getCalcInput()));
        }
      : null,
    onCommitSlope: allowChartSlopeEdit
      ? ({ entryFee, revenueAtPlayers }) => {
          applySlopeToState(entryFee, revenueAtPlayers, result.baseTotalCost);
          render();
          showToast(
            `Pendiente fijada: entrada ~${formatMoney(entryFee, state.currency)} · beneficio ${formatMoney(
              revenueAtPlayers - result.baseTotalCost,
              state.currency
            )}`
          );
        }
      : null,
    onSelectPoint: allowChartSlopeEdit
      ? ({ players: n, revenue }) => {
          if (state.profitMode === 'fixed-prizes') return;
          const cost = result.baseTotalCost;
          const np = Math.max(1, Math.round(n));
          simulatedPlayers = null;
          state.players = np;
          if (state.profitMode === 'fixed') {
            state.targetProfit = Math.max(0, Math.round(revenue - cost));
          } else if (state.profitMode === 'percent') {
            if (cost > 0) state.targetProfitPct = Math.max(0, Math.round((revenue / cost - 1) * 100));
          } else if (state.profitMode === 'entry') {
            state.fixedEntryFee = Math.max(0, Math.round((revenue / np) * 2) / 2);
          }
          render();
          showToast(
            `Fijado: ${np} jugadores base · beneficio objetivo ${formatMoney(revenue - cost, state.currency)}`
          );
        }
      : null,
  });
  renderPayoutChart(
    els.payoutChart,
    result.payouts,
    result.entryFee,
    result.currency,
    result.playerReturnPct
  );
  renderVoucherSimulator(result);
  if (selectedCard) updatePreviewMarketInfo();
}

// --- Scryfall Search Combobox ---

function hideDropdown() {
  els.cardResults.classList.add('hidden');
  els.cardSearch.setAttribute('aria-expanded', 'false');
  els.cardSearch.removeAttribute('aria-activedescendant');
  activeResultIdx = -1;
}

function renderDropdown(cards) {
  els.cardResults.textContent = '';
  if (!cards.length) {
    const li = document.createElement('li');
    li.className = 'result-item';
    li.textContent = 'No se encontraron cartas con ese nombre.';
    els.cardResults.appendChild(li);
    els.cardResults.classList.remove('hidden');
    els.cardSearch.setAttribute('aria-expanded', 'true');
    return;
  }

  cards.forEach((card, idx) => {
    const li = document.createElement('li');
    li.id = `card-opt-${idx}`;
    li.className = 'result-item';
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', idx === activeResultIdx ? 'true' : 'false');

    if (card.imageSmall) {
      const img = document.createElement('img');
      img.className = 'result-thumb';
      img.src = card.imageSmall;
      img.alt = '';
      img.loading = 'lazy';
      li.appendChild(img);
    }

    const main = document.createElement('div');
    main.className = 'result-main';
    const name = document.createElement('div');
    name.className = 'result-name';
    name.textContent = card.name;
    const meta = document.createElement('div');
    meta.className = 'result-meta';
    meta.textContent = `${card.setCode} · ${card.setName}${
      card.collectorNumber ? ` #${card.collectorNumber}` : ''
    }`;
    main.append(name, meta);
    li.appendChild(main);

    const priceBox = document.createElement('div');
    priceBox.className = 'result-price';
    const market = getMarketPrice(card.prices, state.currency, 'nonfoil');
    const mainPrice = document.createElement('strong');
    mainPrice.textContent = market.price !== null ? formatMoney(market.price, state.currency) : '—';
    const foilKey = `${state.currency}_foil`;
    const foilText = document.createElement('span');
    foilText.textContent = card.prices[foilKey]
      ? `Foil: ${formatMoney(Number(card.prices[foilKey]), state.currency)}`
      : 'Sin foil';
    priceBox.append(mainPrice, foilText);
    li.appendChild(priceBox);

    li.addEventListener('mousedown', (e) => {
      e.preventDefault();
      selectCard(card);
    });
    els.cardResults.appendChild(li);
  });

  els.cardResults.classList.remove('hidden');
  els.cardSearch.setAttribute('aria-expanded', 'true');
}

function updateActiveOption(nextIdx) {
  if (!searchResults.length) return;
  activeResultIdx = (nextIdx + searchResults.length) % searchResults.length;
  els.cardResults.querySelectorAll('[role="option"]').forEach((el, idx) => {
    const selected = idx === activeResultIdx;
    el.setAttribute('aria-selected', selected ? 'true' : 'false');
    if (selected) {
      els.cardSearch.setAttribute('aria-activedescendant', el.id);
      el.scrollIntoView({ block: 'nearest' });
    }
  });
}

async function runCardSearch() {
  const q = els.cardSearch.value.trim();
  els.searchError.classList.add('hidden');
  if (q.length < 2) {
    els.searchStatus.textContent = '';
    searchResults = [];
    hideDropdown();
    return;
  }

  if (searchAbort) searchAbort.abort();
  searchAbort = new AbortController();
  els.searchStatus.textContent = 'Buscando…';

  const unique = els.togglePrints.checked ? 'prints' : 'cards';
  try {
    searchResults = await fetchScryfallCards(q, unique, searchAbort.signal);
    activeResultIdx = -1;
    els.searchStatus.textContent = searchResults.length ? `${searchResults.length} res.` : '';
    renderDropdown(searchResults);
  } catch (err) {
    if (err.name === 'AbortError') return;
    els.searchStatus.textContent = '';
    els.searchError.textContent =
      err.message ||
      'No se pudo conectar con Scryfall. Comprueba tu conexión o introduce el precio manualmente.';
    els.searchError.classList.remove('hidden');
    hideDropdown();
  }
}

function populateVersionSelect(prints, selectedId) {
  els.previewVersion.textContent = '';
  for (const p of prints) {
    els.previewVersion.appendChild(new Option(printOptionLabel(p), p.id));
  }
  if (selectedId) els.previewVersion.value = selectedId;
}

function updatePreviewMarketInfo() {
  if (!selectedCard) return;
  const finish = els.previewFinish.value;
  const market = getMarketPrice(selectedCard.prices, state.currency, finish);
  els.previewPrice.placeholder = market.price !== null ? market.price.toFixed(2) : '0.00';
  const norm = selectedCard.prices[state.currency];
  const foil = selectedCard.prices[`${state.currency}_foil`];
  els.previewMarketNote.textContent =
    market.price !== null
      ? `Mercado Scryfall (Normal: ${norm ? formatMoney(Number(norm), state.currency) : '—'} · Foil: ${
          foil ? formatMoney(Number(foil), state.currency) : '—'
        })`
      : 'Sin precio en Scryfall: puedes introducirlo manualmente.';

  const year = selectedCard.releasedAt ? Number(selectedCard.releasedAt.slice(0, 4)) : NaN;
  const isOld = Number.isFinite(year) && year <= 2003;
  const isExpensive = market.price !== null && market.price >= 100;
  if (isOld || isExpensive) {
    els.previewConditionHint.textContent =
      'Carta antigua o de alto valor: verifica el estado (EX/GD/LP/PL) y ajusta el coste de adquisición.';
    els.previewConditionHint.classList.remove('hidden');
  } else {
    els.previewConditionHint.classList.add('hidden');
  }
}

async function renderSavedCards() {
  const items = await listSavedCards(24);
  const has = items.length > 0;
  els.savedCards.classList.toggle('hidden', !has);
  els.savedCardsCount.textContent = String(items.length);
  els.savedCardsList.textContent = '';
  if (!has) return;

  for (const { card, imageUrl } of items) {
    const tile = document.createElement('div');
    tile.className = 'saved-card-tile';
    tile.setAttribute('role', 'button');
    tile.tabIndex = 0;
    tile.title = `Seleccionar ${card.name} (${card.setCode}${card.collectorNumber ? ` #${card.collectorNumber}` : ''})`;

    const img = document.createElement('img');
    img.src = imageUrl;
    img.alt = card.name;
    img.loading = 'lazy';

    const meta = document.createElement('div');
    meta.className = 'saved-card-meta';
    const nameEl = document.createElement('div');
    nameEl.className = 'saved-card-name';
    nameEl.textContent = card.name;
    const setEl = document.createElement('div');
    setEl.className = 'saved-card-set';
    setEl.textContent = `${card.setCode}${card.collectorNumber ? ` #${card.collectorNumber}` : ''}`;
    meta.append(nameEl, setEl);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'saved-card-del';
    delBtn.textContent = '×';
    delBtn.title = `Quitar ${card.name} de guardadas`;
    delBtn.setAttribute('aria-label', `Quitar ${card.name} de guardadas`);
    delBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await removeSavedCard(card.id);
      renderSavedCards();
    });

    const onPick = () => selectCard(card);
    tile.addEventListener('click', onPick);
    tile.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onPick();
      }
    });

    tile.append(img, meta, delBtn);
    els.savedCardsList.appendChild(tile);
  }
}

function selectCard(card, { keepPrints = false } = {}) {
  selectedCard = card;
  hideDropdown();
  els.cardSearch.value = card.name;
  const remoteImg = card.imageNormal || card.imageSmall || '';
  els.previewImg.src = getCachedObjectUrl(card.id) || remoteImg;
  els.previewImg.alt = card.name;
  els.previewName.textContent = card.name;
  els.previewMeta.textContent = `${card.setName} (${card.setCode}${
    card.collectorNumber ? ` #${card.collectorNumber}` : ''
  })${card.releasedAt ? ` · ${card.releasedAt.slice(0, 4)}` : ''}${
    card.rarity ? ` · ${card.rarity}` : ''
  }${card.typeLine ? ` · ${card.typeLine}` : ''}`;
  if (!keepPrints) {
    els.previewFinish.value = 'nonfoil';
    els.previewCondition.value = 'NM';
    els.previewPlace.value = '';
    els.previewQty.value = '';
    currentCardPrints = [card];
    populateVersionSelect(currentCardPrints, card.id);
    const targetName = card.name;
    fetchPrints(card).then((prints) => {
      if (!selectedCard || selectedCard.name !== targetName || !prints.length) return;
      const list = prints.some((p) => p.id === selectedCard.id)
        ? prints
        : [selectedCard, ...prints];
      currentCardPrints = list;
      populateVersionSelect(list, selectedCard.id);
    });
  }
  els.previewPrice.value = '';
  updatePreviewMarketInfo();
  els.selectedCardBox.classList.remove('hidden');

  const cardId = card.id;
  saveCard(card).then((cachedUrl) => {
    if (selectedCard && selectedCard.id === cardId && cachedUrl) {
      els.previewImg.src = cachedUrl;
    }
    renderSavedCards();
  });

  // Background price refresh when online
  if (card.id) {
    fetch(`https://api.scryfall.com/cards/${encodeURIComponent(card.id)}`, {
      headers: { Accept: 'application/json' },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((raw) => {
        if (!raw) return;
        const fresh = normalizeScryfallCard(raw);
        updateSavedCardMeta(fresh.id, fresh);
        if (selectedCard && selectedCard.id === fresh.id) {
          selectedCard = fresh;
          updatePreviewMarketInfo();
        }
      })
      .catch(() => {
        // Offline or network error: keep cached data
      });
  }
}

// --- Reusable Card Version Picker Dialog (Staples, Prizes, Example Lists) ---

function populateVersionDialogTiers(selectedTier = 0) {
  const result = calcTournament(getCalcInput());
  const cutoffs = Array.isArray(result.tierCutoffs) ? result.tierCutoffs : [];
  els.verTier.textContent = '';
  els.verTier.appendChild(new Option('Base (siempre)', '0'));
  for (const n of cutoffs) {
    els.verTier.appendChild(new Option(`≥${n} jug.`, String(n)));
  }
  els.verTier.value = String(selectedTier);
}

function updateVersionDialogPreview() {
  if (!versionModalCtx?.card) return;
  const card = versionModalCtx.card;
  const finish = els.verFinish.value || 'nonfoil';
  const market = getMarketPrice(card.prices, state.currency, finish);
  const costInfo = calcExampleCardCost(card, state.currency);
  const remoteImg = card.imageNormal || card.imageSmall || '';
  if (remoteImg) {
    els.verImg.src = getCachedObjectUrl(card.id) || remoteImg;
  }
  els.verCardName.textContent = card.name;
  els.verCardMeta.textContent = `${card.setName || ''}${card.setCode ? ` (${card.setCode}` : ''}${
    card.collectorNumber ? ` #${card.collectorNumber}` : ''
  }${card.setCode ? ')' : ''}${card.releasedAt ? ` · ${card.releasedAt.slice(0, 4)}` : ''}`;
  els.verPrice.placeholder = market.price !== null ? market.price.toFixed(2) : '0.00';

  const norm = card.prices?.[state.currency];
  const foil = card.prices?.[`${state.currency}_foil`];
  els.verMarketNote.textContent =
    market.price !== null
      ? `Mercado Scryfall (Normal: ${norm ? formatMoney(Number(norm), state.currency) : '—'} · Foil: ${
          foil ? formatMoney(Number(foil), state.currency) : '—'
        })`
      : 'Sin precio publicado en Scryfall: puedes fijarlo manualmente.';

  if (costInfo.hasSurcharge) {
    const why = costInfo.isReserved && costInfo.isOld
      ? 'Reserved List y antigua (≤2003)'
      : costInfo.isReserved
        ? 'Reserved List'
        : 'Edición antigua (≤2003)';
    els.verSurchargeNote.textContent = `${why}: en propuestas automáticas aplica sobrecoste +20% (${formatMoney(
      costInfo.effectiveCost,
      state.currency
    )}). Verifica estado y coste de adquisición.`;
    els.verSurchargeNote.classList.remove('hidden');
  } else {
    els.verSurchargeNote.classList.add('hidden');
  }
}

function openVersionDialog(card, options = {}) {
  const mode = options.mode || 'add';
  versionModalCtx = {
    mode,
    prizeId: options.prizeId || null,
    origName: card.name,
    card,
  };
  versionModalPrints = [card];
  els.verSelect.textContent = '';
  els.verSelect.appendChild(new Option(printOptionLabel(card), card.id || 'current'));
  els.verFinish.value = options.finish || 'nonfoil';
  els.verCondition.value = options.condition || 'NM';
  els.verPlace.value = options.place || els.staplesPlace.value.trim() || '1º';
  els.verQty.value = String(options.qty || 1);
  els.verPrice.value =
    options.manualPrice !== null && options.manualPrice !== undefined
      ? String(options.manualPrice)
      : '';
  populateVersionDialogTiers(options.minPlayers ?? activeTierTarget);
  els.btnConfirmVersion.textContent =
    mode === 'edit-prize'
      ? 'Guardar edición'
      : mode === 'edit-example'
        ? 'Usar en propuesta'
        : 'Confirmar y añadir';
  updateVersionDialogPreview();

  if (typeof els.versionDialog.showModal === 'function') {
    els.versionDialog.showModal();
  }

  const targetName = card.name;
  fetchPrints(card).then((prints) => {
    if (!versionModalCtx || versionModalCtx.origName !== targetName || !prints.length) return;
    const list = card.id && prints.some((p) => p.id === card.id) ? prints : [card, ...prints];
    versionModalPrints = list;
    els.verSelect.textContent = '';
    for (const p of list) {
      els.verSelect.appendChild(new Option(printOptionLabel(p), p.id));
    }
    if (card.id) els.verSelect.value = card.id;
  });
}

// --- Commander Staples (Salt Score sort + manual "Cargar más" 24/click) ---

async function ensureSaltScoresLoaded() {
  if (saltScoresLoaded || saltScoresLoading) return;
  saltScoresLoading = true;
  try {
    const res = await fetch('/api/salt-scores', { headers: { Accept: 'application/json' } });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.items) && data.items.length > 0) {
        liveSaltMap = buildSaltMap(data.items);
        saltScoresLoaded = true;
      }
    }
  } catch {
    // Keep built-in EDHREC snapshot
  } finally {
    saltScoresLoading = false;
  }
}

async function ensureMetaStaplesLoaded(format) {
  const fmt = String(format || '').trim().toLowerCase();
  if (!MTGTOP8_FORMATS[fmt]) return null;
  if (liveMetaStaplesByFormat.has(fmt)) return liveMetaStaplesByFormat.get(fmt);

  let source = 'snapshot';
  let items = META_STAPLES_SNAPSHOT[fmt] || [];
  if (API_BASE !== null) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetch(`${API_BASE}/api/meta-staples?format=${encodeURIComponent(fmt)}`, {
        signal: ctrl.signal,
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.items) && data.items.length > 0) {
          items = data.items;
          source = data.source || 'mtgtop8';
        }
      }
    } catch {
      // Keep built-in MTGTop8 snapshot fallback
    } finally {
      clearTimeout(timer);
    }
  }

  const entry = { source, items, map: buildMetaStaplesMap(items) };
  liveMetaStaplesByFormat.set(fmt, entry);
  return entry;
}

function cardMatchesStaplesFilters(card, qText, minPrice, maxPrice, rlMode) {
  if (!card || !card.name) return false;
  if (qText) {
    const needle = qText.toLowerCase();
    const hay = `${card.name} ${card.typeLine || ''} ${card.setName || ''}`.toLowerCase();
    if (!hay.includes(needle)) return false;
  }
  if (rlMode === 'no_rl' && card.reserved) return false;
  if (rlMode === 'only_rl' && !card.reserved) return false;
  const price = getMarketPrice(card.prices, state.currency, 'nonfoil').price;
  if (minPrice > 0 && (price === null || price < minPrice)) return false;
  if (maxPrice > 0 && (price === null || price > maxPrice)) return false;
  return true;
}

function updateStaplesCountLabel() {
  if (!els.staplesCountLabel) return;
  const meta = getFormatMeta(state.format);
  if (!staplesShownCount) {
    els.staplesCountLabel.textContent =
      meta.id === 'commander'
        ? 'Catálogo de staples de Commander ordenado por Salt Score.'
        : `Catálogo de staples legales en ${meta.isLimited ? 'MTG' : meta.label}.`;
    return;
  }
  const total = Math.max(staplesTotalCards, staplesShownCount + staplesQueue.length);
  els.staplesCountLabel.textContent =
    meta.id === 'commander'
      ? `Mostrando ${staplesShownCount} de ${total} staples · ordenados por Salt Score`
      : MTGTOP8_FORMATS[meta.id]
        ? `Mostrando ${staplesShownCount} de ${total} staples · ordenados por metajuego MTGTop8`
        : `Mostrando ${staplesShownCount} de ${total} staples · ${meta.isLimited ? 'MTG' : meta.label}`;
}

function updateStaplesPagerButton() {
  const remaining = staplesQueue.length > 0
    ? Math.max(staplesQueue.length, staplesTotalCards - staplesShownCount)
    : Math.max(0, staplesTotalCards - staplesShownCount);
  const canLoadMore = staplesQueue.length > 0 || staplesRemoteHasMore;
  els.staplesPager.classList.toggle('hidden', !canLoadMore);
  els.btnStaplesMore.disabled = false;
  els.btnStaplesMore.textContent = remaining > 0
    ? `Cargar más staples (${remaining} restantes)`
    : 'Cargar más staples';
}

function renderStaples(cards, { append = false } = {}) {
  if (!append) {
    els.staplesGrid.textContent = '';
    staplesShownCount = 0;
  }
  if (!cards.length && !staplesShownCount) {
    const fmtMeta = getFormatMeta(state.format);
    els.staplesStatus.textContent = `No se encontraron cartas de ${fmtMeta.isLimited ? 'MTG' : fmtMeta.label} con estos filtros.`;
    els.staplesStatus.classList.remove('hidden');
    els.staplesPager.classList.add('hidden');
    updateStaplesCountLabel();
    return;
  }
  els.staplesStatus.classList.add('hidden');

  const frag = document.createDocumentFragment();
  for (const card of cards) {
    const tile = document.createElement('article');
    tile.className = 'staple-tile';

    const imgBtn = document.createElement('button');
    imgBtn.type = 'button';
    imgBtn.className = 'staple-img-btn';
    imgBtn.title = `Ver ${card.name}`;
    const img = document.createElement('img');
    img.src = card.imageNormal || card.imageSmall || '';
    img.alt = card.name;
    img.loading = 'lazy';
    imgBtn.appendChild(img);
    imgBtn.addEventListener('click', () =>
      openImageDialog(card.name, card.imageNormal || card.imageSmall, card.id)
    );

    const name = document.createElement('div');
    name.className = 'staple-name';
    name.textContent = card.name;
    name.title = card.name;

    const meta = document.createElement('div');
    meta.className = 'staple-meta';
    const costInfo = calcExampleCardCost(card, state.currency);
    const priceStrong = document.createElement('strong');
    priceStrong.textContent =
      costInfo.marketPrice > 0 ? formatMoney(costInfo.marketPrice, state.currency) : '—';
    const setSpan = document.createElement('span');
    setSpan.textContent = card.setCode;
    meta.append(priceStrong, setSpan);

    const badgesWrap = document.createElement('div');
    badgesWrap.className = 'staple-badges';
    const fmtMetaForBadge = getFormatMeta(state.format);
    if (fmtMetaForBadge.id === 'commander') {
      const salt = getCardSaltScore(card, liveSaltMap);
      if (salt !== null) {
        const saltBadge = document.createElement('span');
        saltBadge.className = 'badge badge-salt';
        saltBadge.title = 'Índice de impacto / salt EDHREC';
        saltBadge.textContent = `Salt ${salt.toFixed(2).replace('.', ',')}`;
        badgesWrap.appendChild(saltBadge);
      }
    } else if (MTGTOP8_FORMATS[fmtMetaForBadge.id]) {
      const metaInfo = getCardMetaInfo(card, liveMetaStaplesByFormat.get(fmtMetaForBadge.id)?.map);
      if (metaInfo) {
        const metaBadge = document.createElement('span');
        metaBadge.className = 'badge badge-salt';
        metaBadge.title = `Presente en el ${metaInfo.metaPct.toFixed(1)}% de mazos ${fmtMetaForBadge.label} en MTGTop8 (media ${metaInfo.avgCopies} copias)`;
        metaBadge.textContent = `Meta ${metaInfo.metaPct.toFixed(0)}%`;
        badgesWrap.appendChild(metaBadge);
      }
    }
    if (costInfo.hasSurcharge) {
      const b = document.createElement('span');
      b.className = `badge ${costInfo.isReserved ? 'badge-rl' : 'badge-surcharge'}`;
      b.textContent = costInfo.isReserved ? 'RL +20%' : '≤2003 +20%';
      badgesWrap.appendChild(b);
    }

    if (badgesWrap.childNodes.length > 0) {
      tile.append(imgBtn, name, meta, badgesWrap);
    } else {
      tile.append(imgBtn, name, meta);
    }

    const actions = document.createElement('div');
    actions.className = 'staple-actions';

    const verBtn = document.createElement('button');
    verBtn.type = 'button';
    verBtn.className = 'mac-btn mac-btn-primary mac-btn-sm';
    verBtn.textContent = 'Elegir versión…';
    verBtn.addEventListener('click', () => {
      openVersionDialog(card, {
        mode: 'add',
        place: els.staplesPlace.value.trim() || '1º',
        minPlayers: activeTierTarget,
      });
    });

    actions.appendChild(verBtn);
    tile.appendChild(actions);
    frag.appendChild(tile);
    staplesShownCount += 1;
  }
  els.staplesGrid.appendChild(frag);
  updateStaplesPagerButton();
  updateStaplesCountLabel();
}

async function fetchStaplesScryfallPage(pageNum, signal) {
  try {
    return await scryfallSearchPage(
      { q: buildStaplesQuery(true), order: 'edhrec', unique: 'cards' },
      pageNum,
      signal
    );
  } catch (err) {
    if (err.status === 400) {
      return scryfallSearchPage(
        { q: buildStaplesQuery(false), order: 'edhrec', unique: 'cards' },
        pageNum,
        signal
      );
    }
    throw err;
  }
}

async function loadStaples({ append = false } = {}) {
  if (activeAddTab !== 'staples') return;
  const reqId = ++staplesReqSeq;
  els.staplesError.classList.add('hidden');

  if (staplesAbort) staplesAbort.abort();
  staplesAbort = new AbortController();
  const { signal } = staplesAbort;

  const meta = getFormatMeta(state.format);
  const qText = String(els.staplesQuery?.value ?? '').trim();
  const rlMode = meta.hasReservedList ? els.staplesRlFilter?.value || 'all' : 'all';
  const minPrice = Number(state.stapleMin) || 0;
  const maxPrice = Number(state.stapleMax) || 0;
  const cur = state.currency === 'usd' ? 'usd' : 'eur';

  if (!append) {
    staplesQueue = [];
    staplesShownCount = 0;
    staplesSeenNames = new Set();
    staplesRemotePage = 1;
    staplesRemoteHasMore = false;
    staplesTotalCards = 0;
    els.staplesStatus.textContent =
      meta.id === 'commander'
        ? 'Cargando staples ordenados por Salt Score…'
        : `Cargando staples de ${meta.isLimited ? 'MTG' : meta.label}…`;
    els.staplesStatus.classList.remove('hidden');
    els.staplesGrid.textContent = '';
    els.staplesPager.classList.add('hidden');
  } else {
    els.btnStaplesMore.disabled = true;
    els.btnStaplesMore.textContent = 'Cargando más…';
  }

  try {
    if (!append) {
      let formatMetaMap = null;
      if (meta.id === 'commander') {
        await ensureSaltScoresLoaded();
        if (reqId !== staplesReqSeq) return;
      } else if (MTGTOP8_FORMATS[meta.id]) {
        const loadedMeta = await ensureMetaStaplesLoaded(meta.id);
        formatMetaMap = loadedMeta?.map || null;
        if (reqId !== staplesReqSeq) return;
      }

      const tasks = [fetchStaplesScryfallPage(1, signal)];
      if (meta.id === 'commander' && !qText) {
        const saltyNames = getTopSaltyNames(liveSaltMap, 120);
        const priceParts = [];
        if (minPrice > 0) priceParts.push(`${cur}>=${minPrice}`);
        if (maxPrice > 0) priceParts.push(`${cur}<=${maxPrice}`);
        if (rlMode === 'no_rl') priceParts.push('-is:reserved');
        if (rlMode === 'only_rl') priceParts.push('is:reserved');
        for (let i = 0; i < saltyNames.length; i += 32) {
          const chunk = saltyNames.slice(i, i + 32);
          const q = `(${chunk.map((n) => `!"${n.replace(/"/g, '')}"`).join(' or ')}) f:commander game:paper -st:memorabilia ${priceParts.join(' ')}`.trim();
          tasks.push(
            scryfallSearchPage({ q, unique: 'cards', order: 'edhrec' }, 1, signal).catch(() => ({
              cards: [],
              totalCards: 0,
              hasMore: false,
              nextPage: 2,
            }))
          );
        }
      } else if (MTGTOP8_FORMATS[meta.id] && !qText && formatMetaMap) {
        const metaNames = getTopMetaNames(formatMetaMap, 64);
        const priceParts = [];
        if (minPrice > 0) priceParts.push(`${cur}>=${minPrice}`);
        if (maxPrice > 0) priceParts.push(`${cur}<=${maxPrice}`);
        if (rlMode === 'no_rl') priceParts.push('-is:reserved');
        if (rlMode === 'only_rl') priceParts.push('is:reserved');
        const fmtClause = meta.scryfallQuery ? `${meta.scryfallQuery} ` : '';
        for (let i = 0; i < metaNames.length; i += 32) {
          const chunk = metaNames.slice(i, i + 32);
          const q = `(${chunk.map((n) => `!"${n.replace(/"/g, '')}"`).join(' or ')}) ${fmtClause}game:paper -st:memorabilia ${priceParts.join(' ')}`.trim();
          tasks.push(
            scryfallSearchPage({ q, unique: 'cards', order: 'edhrec' }, 1, signal).catch(() => ({
              cards: [],
              totalCards: 0,
              hasMore: false,
              nextPage: 2,
            }))
          );
        }
      }

      const results = await Promise.all(tasks);
      if (reqId !== staplesReqSeq) return;

      const baseRes = results[0];
      staplesTotalCards = baseRes.totalCards;
      staplesRemoteHasMore = baseRes.hasMore;
      staplesRemotePage = baseRes.nextPage;

      const merged = [];
      for (const res of results) {
        for (const card of res.cards || []) {
          const key = String(card.name || '').trim().toLowerCase();
          if (!key || staplesSeenNames.has(key)) continue;
          if (!cardMatchesStaplesFilters(card, qText, minPrice, maxPrice, rlMode)) continue;
          staplesSeenNames.add(key);
          merged.push(card);
        }
      }
      const sorted =
        meta.id === 'commander'
          ? sortCardsBySalt(merged, liveSaltMap)
          : formatMetaMap
            ? sortCardsByMeta(merged, formatMetaMap)
            : merged;
      staplesQueue = sorted;
      staplesTotalCards = Math.max(staplesTotalCards, sorted.length);
      const batch = staplesQueue.splice(0, STAPLES_PAGE_SIZE);
      renderStaples(batch, { append: false });
    } else {
      while (staplesQueue.length < STAPLES_PAGE_SIZE && staplesRemoteHasMore) {
        const nextRes = await fetchStaplesScryfallPage(staplesRemotePage, signal);
        if (reqId !== staplesReqSeq) return;
        staplesTotalCards = Math.max(staplesTotalCards, nextRes.totalCards);
        staplesRemoteHasMore = nextRes.hasMore;
        staplesRemotePage = nextRes.nextPage;
        const fresh = [];
        for (const card of nextRes.cards || []) {
          const key = String(card.name || '').trim().toLowerCase();
          if (!key || staplesSeenNames.has(key)) continue;
          staplesSeenNames.add(key);
          fresh.push(card);
        }
        if (fresh.length > 0) {
          const appendMetaMap = MTGTOP8_FORMATS[meta.id]
            ? liveMetaStaplesByFormat.get(meta.id)?.map || null
            : null;
          staplesQueue.push(
            ...(meta.id === 'commander'
              ? sortCardsBySalt(fresh, liveSaltMap)
              : appendMetaMap
                ? sortCardsByMeta(fresh, appendMetaMap)
                : fresh)
          );
        }
      }
      const batch = staplesQueue.splice(0, STAPLES_PAGE_SIZE);
      renderStaples(batch, { append: true });
    }
  } catch (err) {
    if (err.name === 'AbortError') return;
    els.staplesStatus.classList.add('hidden');
    els.staplesError.textContent =
      err.message || 'No se pudieron cargar los staples desde Scryfall.';
    els.staplesError.classList.remove('hidden');
  } finally {
    if (reqId === staplesReqSeq) {
      updateStaplesPagerButton();
    }
  }
}

function scheduleStaplesLoad() {
  clearTimeout(staplesTimer);
  staplesTimer = setTimeout(() => loadStaples({ append: false }), 350);
}

// --- Event Wiring ---

els.selectFormat?.addEventListener('change', () => {
  const nextMeta = getFormatMeta(els.selectFormat.value);
  state.format = nextMeta.id;
  state.eventType = nextMeta.defaultEventType || 'weekly';
  if (nextMeta.isLimited && nextMeta.limitedDefaults) {
    state.limitedUnitsPerPlayer = nextMeta.limitedDefaults.unitsPerPlayer;
    state.limitedUnitCost = nextMeta.limitedDefaults.unitCost;
    state.limitedExtraPerPlayer = 0;
  }
  if (!nextMeta.hasReservedList) {
    exampleIncludeRl = false;
    if (els.staplesRlFilter) els.staplesRlFilter.value = 'all';
  }
  state.stapleMin = nextMeta.minStaplePrice;
  if (els.staplesMin) els.staplesMin.value = String(state.stapleMin);
  examplePoolsLoadedFor = '';
  exampleNormalPool = [];
  exampleRlPool = [];
  exampleCedhPool = [];
  exampleVariantSeed = 0;
  simModeManualOverride = false;
  simulatedPlayers = null;
  render();
  if (isUserAuthenticated()) ensureExamplePoolsLoaded();
  if (activeAddTab === 'staples') loadStaples({ append: false });
});

els.selectEventType?.addEventListener('change', () => {
  state.eventType = els.selectEventType.value || 'weekly';
  saveState();
});

els.limitedUnits?.addEventListener('input', () => {
  state.limitedUnitsPerPlayer = Math.max(0, Number(els.limitedUnits.value) || 0);
  render();
});

els.limitedUnitCost?.addEventListener('input', () => {
  state.limitedUnitCost = Math.max(0, Number(els.limitedUnitCost.value) || 0);
  render();
});

els.limitedExtra?.addEventListener('input', () => {
  state.limitedExtraPerPlayer = Math.max(0, Number(els.limitedExtra.value) || 0);
  render();
});

els.players.addEventListener('input', () => {
  simulatedPlayers = null;
  state.players = Math.max(0, Math.floor(Number(els.players.value) || 0));
  render();
});

els.btnExitSim.addEventListener('click', () => {
  simulatedPlayers = null;
  render();
});

document.querySelectorAll('[data-players]').forEach((btn) => {
  btn.addEventListener('click', () => {
    simulatedPlayers = null;
    state.players = Number(btn.dataset.players);
    render();
  });
});

document.querySelectorAll('[data-currency]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.currency = btn.dataset.currency;
    examplePoolsLoadedFor = '';
    render();
    ensureExamplePoolsLoaded();
    if (activeAddTab === 'staples') scheduleStaplesLoad();
    if (activeView === 'insights') refreshInsightsView();
  });
});

document.querySelectorAll('[data-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.profitMode = btn.dataset.mode;
    if (state.profitMode === 'fixed-prizes') {
      creditAutoApplied = false;
      state.prizes = state.prizes.filter((p) => !p.fromSimulator);
    }
    render();
  });
});

els.profitFixed.addEventListener('input', () => {
  state.targetProfit = Math.max(0, Number(els.profitFixed.value) || 0);
  render();
});
els.profitPct.addEventListener('input', () => {
  state.targetProfitPct = Math.max(0, Number(els.profitPct.value) || 0);
  render();
});
els.fixedEntry.addEventListener('input', () => {
  state.fixedEntryFee = Math.max(0, Number(els.fixedEntry.value) || 0);
  render();
});
els.extraCosts.addEventListener('input', () => {
  state.extraCosts = Math.max(0, Number(els.extraCosts.value) || 0);
  render();
});
els.prizeBudget.addEventListener('input', () => {
  state.prizeBudget = Math.max(0, Number(els.prizeBudget.value) || 0);
  render();
});
els.rounding.addEventListener('change', () => {
  state.roundingStep = Number(els.rounding.value) || 0;
  render();
});

els.btnReset.addEventListener('click', () => {
  state = defaultState();
  if (!isUserAuthenticated() && state.profitMode === 'entry') {
    state.profitMode = 'fixed';
  }
  simulatedPlayers = null;
  activeTierTarget = 0;
  creditAutoApplied = false;
  lastCreditEq = null;
  vsimCollapsed = false;
  tiersSectionCollapsed = false;
  collapsedTierPanels.clear();
  if (els.vsimDistPct) els.vsimDistPct.value = '100';
  if (els.vsimPreset) els.vsimPreset.value = 'top4';
  seedVsimSharesFromPreset('top4', state.players);
  exampleBudgetPct = 85;
  exampleIncludeRl = false;
  exampleVariantSeed = 0;
  exampleCardOverrides = new Map();
  selectedCard = null;
  els.selectedCardBox.classList.add('hidden');
  els.cardSearch.value = '';
  hideDropdown();
  render();
  if (activeAddTab === 'staples') loadStaples({ append: false });
});

document.querySelectorAll('[data-add-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeAddTab = btn.dataset.addTab;
    document
      .querySelectorAll('[data-add-tab]')
      .forEach((b) => b.classList.toggle('active', b === btn));
    els.tabCard.classList.toggle('hidden', activeAddTab !== 'card');
    els.tabStaples.classList.toggle('hidden', activeAddTab !== 'staples');
    els.tabVoucher.classList.toggle('hidden', activeAddTab !== 'voucher');
    els.tabRaffle.classList.toggle('hidden', activeAddTab !== 'raffle');
    if (activeAddTab === 'staples') loadStaples();
    if (activeAddTab === 'voucher') updateVoucherLiveHint();
    if (activeAddTab === 'raffle') updateRaffleLiveHint();
  });
});

document.querySelectorAll('[data-vs-kind]').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeVsKind = btn.dataset.vsKind;
    document
      .querySelectorAll('[data-vs-kind]')
      .forEach((b) => b.classList.toggle('active', b === btn));
    els.vsPanelVoucher.classList.toggle('hidden', activeVsKind !== 'voucher');
    els.vsPanelSealed.classList.toggle('hidden', activeVsKind !== 'sealed');
    els.vsPanelCustom.classList.toggle('hidden', activeVsKind !== 'custom');
  });
});

els.staplesQuery.addEventListener('input', scheduleStaplesLoad);
els.staplesRlFilter.addEventListener('change', () => loadStaples({ append: false }));
els.btnStaplesMore.addEventListener('click', () => loadStaples({ append: true }));
els.staplesMin.addEventListener('input', () => {
  state.stapleMin = Math.max(0, Number(els.staplesMin.value) || 0);
  saveState();
  scheduleStaplesLoad();
});
els.staplesMax.addEventListener('input', () => {
  state.stapleMax = Math.max(0, Number(els.staplesMax.value) || 0);
  saveState();
  scheduleStaplesLoad();
});

document.querySelectorAll('[data-example-pct]').forEach((btn) => {
  btn.addEventListener('click', () => {
    exampleBudgetPct = Number(btn.dataset.examplePct) || 85;
    renderExampleStapleLists(calcTournament(getCalcInput()));
  });
});

els.toggleExampleRl.addEventListener('change', () => {
  exampleIncludeRl = !!els.toggleExampleRl.checked;
  renderExampleStapleLists(calcTournament(getCalcInput()));
});

els.btnRerollExamples.addEventListener('click', () => {
  exampleVariantSeed += 1;
  renderExampleStapleLists(calcTournament(getCalcInput()));
});

els.verSelect.addEventListener('change', () => {
  const chosen = versionModalPrints.find((p) => p.id === els.verSelect.value);
  if (chosen && versionModalCtx) {
    versionModalCtx.card = chosen;
    updateVersionDialogPreview();
  }
});
els.verFinish.addEventListener('change', updateVersionDialogPreview);
els.verDialogClose.addEventListener('click', () => els.versionDialog.close());
els.versionDialog.addEventListener('click', (e) => {
  if (e.target === els.versionDialog) els.versionDialog.close();
});
els.btnConfirmVersion.addEventListener('click', () => {
  if (!versionModalCtx?.card) return;
  const chosen = versionModalCtx.card;
  const finish = els.verFinish.value || 'nonfoil';
  const condition = els.verCondition.value || 'NM';
  const place = els.verPlace.value.trim() || '1º';
  const qty = parseQtyInput(els.verQty);
  const minPlayers = Math.max(0, Math.floor(Number(els.verTier.value) || 0));
  const market = getMarketPrice(chosen.prices, state.currency, finish);
  const parsedPrice = parseNumInput(els.verPrice);
  const manualPrice =
    parsedPrice !== null &&
    (market.price === null || Math.abs(parsedPrice - market.price) > 0.005)
      ? parsedPrice
      : null;

  if (versionModalCtx.mode === 'edit-prize' && versionModalCtx.prizeId) {
    updatePrize(versionModalCtx.prizeId, {
      scryfallId: chosen.id,
      name: chosen.name,
      setName: chosen.setName || '',
      setCode: chosen.setCode || '',
      collectorNumber: chosen.collectorNumber || '',
      releasedAt: chosen.releasedAt || '',
      reserved: !!chosen.reserved,
      printsSearchUri: chosen.printsSearchUri || '',
      imageSmall: chosen.imageSmall || '',
      imageUrl: chosen.imageNormal || chosen.imageSmall || '',
      prices: chosen.prices,
      finish,
      condition,
      place,
      qty,
      minPlayers,
      manualPrice,
    });
    ensureCardCached(chosen).then(() => renderSavedCards());
    showToast(`Edición actualizada: ${chosen.name} (${chosen.setCode}).`);
  } else if (versionModalCtx.mode === 'edit-example') {
    exampleCardOverrides.set(chosen.name.toLowerCase(), chosen);
    renderExampleStapleLists(calcTournament(getCalcInput()));
    showToast(`Versión seleccionada: ${chosen.name} (${chosen.setCode}).`);
  } else {
    pushCardPrize(chosen, {
      finish,
      condition,
      place,
      qty,
      minPlayers,
      manualPrice,
    });
    render();
    showToast(`${chosen.name} (${chosen.setCode}) añadido a ${tierDestLabel(minPlayers)}.`);
  }
  els.versionDialog.close();
});

els.cardSearch.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runCardSearch, 250);
});

els.togglePrints.addEventListener('change', () => {
  if (els.cardSearch.value.trim().length >= 2) runCardSearch();
});

els.cardSearch.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    updateActiveOption(activeResultIdx + 1);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    updateActiveOption(activeResultIdx - 1);
  } else if (e.key === 'Enter' && activeResultIdx >= 0 && searchResults[activeResultIdx]) {
    e.preventDefault();
    selectCard(searchResults[activeResultIdx]);
  } else if (e.key === 'Escape') {
    hideDropdown();
  }
});

els.cardSearch.addEventListener('blur', () => {
  setTimeout(hideDropdown, 150);
});

els.previewFinish.addEventListener('change', updatePreviewMarketInfo);

els.previewVersion.addEventListener('change', () => {
  const chosen = currentCardPrints.find((p) => p.id === els.previewVersion.value);
  if (chosen) selectCard(chosen, { keepPrints: true });
});

els.btnClearCard.addEventListener('click', () => {
  selectedCard = null;
  currentCardPrints = [];
  els.selectedCardBox.classList.add('hidden');
  els.cardSearch.value = '';
  els.cardSearch.focus();
});

els.btnAddCard.addEventListener('click', () => {
  if (!selectedCard) return;
  const finish = els.previewFinish.value;
  const condition = els.previewCondition.value || 'NM';
  const market = getMarketPrice(selectedCard.prices, state.currency, finish);
  const parsedPrice = parseNumInput(els.previewPrice);
  const manualPrice =
    parsedPrice !== null &&
    (market.price === null || Math.abs(parsedPrice - market.price) > 0.005)
      ? parsedPrice
      : null;

  pushCardPrize(selectedCard, {
    finish,
    condition,
    place: els.previewPlace.value.trim() || '1º',
    qty: parseQtyInput(els.previewQty),
    minPlayers: activeTierTarget,
    manualPrice,
  });

  selectedCard = null;
  currentCardPrints = [];
  els.selectedCardBox.classList.add('hidden');
  els.cardSearch.value = '';
  els.searchStatus.textContent = '';
  els.previewPlace.value = '';
  els.previewQty.value = '';
  els.previewPrice.value = '';
  render();
});

els.btnAddCustom.addEventListener('click', () => {
  const name = els.customName.value.trim();
  if (!name) {
    els.customName.focus();
    showToast('Completa la descripción del premio.');
    return;
  }
  const price = parseNumInput(els.customPrice) ?? 0;
  state.prizes.push({
    id: makeId(),
    kind: 'custom',
    name,
    setName: '',
    setCode: '',
    imageSmall: '',
    imageUrl: '',
    finish: 'nonfoil',
    place: els.customPlace.value.trim() || '2º',
    qty: parseQtyInput(els.customQty),
    minPlayers: activeTierTarget,
    prices: { eur: null, eur_foil: null, usd: null, usd_foil: null },
    manualPrice: price,
  });
  els.customName.value = '';
  els.customPlace.value = '';
  els.customQty.value = '';
  els.customPrice.value = '';
  render();
});

els.dialogClose.addEventListener('click', () => els.imageDialog.close());
els.imageDialog.addEventListener('click', (e) => {
  if (e.target === els.imageDialog) els.imageDialog.close();
});

// --- Vales, Sellado & Raffle Live Hints + Add Actions ---

function showToast(msg) {
  clearTimeout(toastTimer);
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, 3000);
}

function updateVoucherLiveHint() {
  const face = parseNumInput(els.voucherFace);
  if (face === null || face <= 0) {
    els.voucherLiveHint.textContent = 'Introduce el valor facial para ver el coste real';
    return;
  }
  const marginRaw = parseNumInput(els.voucherMargin);
  const margin = Math.min(95, Math.max(0, marginRaw === null ? 40 : marginRaw));
  const cost = face * (1 - margin / 100);
  const save = face - cost;
  els.voucherLiveHint.textContent = `Coste real de reposición: ${formatMoney(
    cost,
    state.currency
  )} (ahorro ${formatMoney(save, state.currency)} por vale)`;
}

els.voucherFace.addEventListener('input', updateVoucherLiveHint);
els.voucherMargin.addEventListener('input', updateVoucherLiveHint);

els.btnAddVoucher.addEventListener('click', () => {
  const faceValue = parseNumInput(els.voucherFace);
  if (faceValue === null || faceValue <= 0) {
    els.voucherFace.focus();
    showToast('Completa el valor facial del vale.');
    return;
  }
  const marginRaw = parseNumInput(els.voucherMargin);
  const storeMarginPct = Math.min(95, Math.max(0, marginRaw === null ? 40 : marginRaw));
  const place = els.voucherPlace.value.trim() || '1º';
  const qty = parseQtyInput(els.voucherQty);
  state.prizes.push({
    id: makeId(),
    kind: 'voucher',
    name: `Vale tienda (${formatMoney(faceValue, state.currency)})`,
    setName: '',
    setCode: '',
    imageSmall: '',
    imageUrl: '',
    finish: 'nonfoil',
    place,
    qty,
    minPlayers: activeTierTarget,
    faceValue,
    storeMarginPct,
    prices: { eur: null, eur_foil: null, usd: null, usd_foil: null },
  });
  els.voucherFace.value = '';
  els.voucherMargin.value = '';
  els.voucherPlace.value = '';
  els.voucherQty.value = '';
  updateVoucherLiveHint();
  render();
});

const SEALED_PRESETS = {
  play: { name: 'Sobre Play', cost: 3.4, market: 5.5 },
  collector: { name: 'Sobre Collector', cost: 17.5, market: 26.0 },
  bundle: { name: 'Bundle', cost: 30.0, market: 45.0 },
};

document.querySelectorAll('[data-sealed-preset]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const preset = SEALED_PRESETS[btn.dataset.sealedPreset];
    if (!preset) return;
    els.sealedName.value = preset.name;
    els.sealedCost.value = preset.cost.toFixed(2);
    els.sealedMarket.value = preset.market.toFixed(2);
  });
});

els.btnAddSealed.addEventListener('click', () => {
  const costParsed = parseNumInput(els.sealedCost);
  const marketParsed = parseNumInput(els.sealedMarket);
  if ((costParsed === null || costParsed <= 0) && (marketParsed === null || marketParsed <= 0)) {
    els.sealedCost.focus();
    showToast('Completa el coste distribuidor o el PVP percibido.');
    return;
  }
  const name = els.sealedName.value.trim() || 'Producto sellado';
  const manualCost = costParsed ?? 0;
  const marketValue = marketParsed ?? manualCost;
  const place = els.sealedPlace.value.trim() || '3º-4º';
  const qty = parseQtyInput(els.sealedQty);
  state.prizes.push({
    id: makeId(),
    kind: 'sealed',
    name,
    setName: '',
    setCode: '',
    imageSmall: '',
    imageUrl: '',
    finish: 'nonfoil',
    place,
    qty,
    minPlayers: activeTierTarget,
    manualCost,
    marketValue,
    prices: { eur: null, eur_foil: null, usd: null, usd_foil: null },
  });
  els.sealedName.value = '';
  els.sealedCost.value = '';
  els.sealedMarket.value = '';
  els.sealedPlace.value = '';
  els.sealedQty.value = '';
  render();
});

function updateRaffleLiveHint() {
  const cost = parseNumInput(els.raffleCost);
  const market = parseNumInput(els.raffleMarket);
  if ((cost === null || cost <= 0) && (market === null || market <= 0)) {
    els.raffleLiveHint.textContent = 'Introduce coste y PVP para ver el impacto';
    return;
  }
  const cVal = cost ?? 0;
  const mVal = market ?? 0;
  const qty = parseQtyInput(els.raffleQty);
  const players = Math.max(1, state.players || 1);
  const boostPct = Math.min(100, Math.round((qty / players) * 100));
  els.raffleLiveHint.textContent = `Capital liberado: ${formatMoney(
    mVal * qty,
    state.currency
  )} PVP vs ${formatMoney(cVal * qty, state.currency)} coste · +${boostPct}% asistentes con premio`;
}

els.raffleCost.addEventListener('input', updateRaffleLiveHint);
els.raffleMarket.addEventListener('input', updateRaffleLiveHint);
els.raffleQty.addEventListener('input', updateRaffleLiveHint);

els.btnAddRaffle.addEventListener('click', () => {
  const name = els.raffleName.value.trim();
  if (!name) {
    els.raffleName.focus();
    showToast('Completa el nombre del artículo de stock.');
    return;
  }
  const costParsed = parseNumInput(els.raffleCost);
  const marketParsed = parseNumInput(els.raffleMarket);
  if ((costParsed === null || costParsed <= 0) && (marketParsed === null || marketParsed <= 0)) {
    els.raffleCost.focus();
    showToast('Completa el coste real o el valor PVP.');
    return;
  }
  const manualCost = costParsed ?? 0;
  const marketValue = marketParsed ?? manualCost;
  const qty = parseQtyInput(els.raffleQty);
  const place = els.rafflePlace.value.trim() || 'Sorteo';
  state.prizes.push({
    id: makeId(),
    kind: 'raffle',
    name,
    setName: '',
    setCode: '',
    imageSmall: '',
    imageUrl: '',
    finish: 'nonfoil',
    place,
    qty,
    minPlayers: activeTierTarget,
    manualCost,
    marketValue,
    isDeadStock: true,
    prices: { eur: null, eur_foil: null, usd: null, usd_foil: null },
  });
  els.raffleName.value = '';
  els.raffleCost.value = '';
  els.raffleMarket.value = '';
  els.raffleQty.value = '';
  els.rafflePlace.value = '';
  render();
  updateRaffleLiveHint();
});

// --- View Navigation & Backend Status ---

function syncSimulatorModeUI() {
  const is1v1 = simMode === '1v1';
  document.querySelectorAll('[data-sim-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.simMode === simMode);
  });
  if (els.simTitle) els.simTitle.textContent = is1v1 ? 'Simulador Suizo 1v1' : 'Simulador cEDH';
  if (els.simSubtitle) {
    els.simSubtitle.textContent = is1v1
      ? 'Premio fijo por partida ganada y bote adicional para el Top Cut'
      : 'Premio fijo por mesa ganada y el resto repartido según clasificación final';
  }
  if (els.cedhKpiBountyLabel) {
    els.cedhKpiBountyLabel.textContent = is1v1 ? 'Por victorias 1v1' : 'Por mesas ganadas';
  }
  if (els.lblCedhPodPrize) {
    els.lblCedhPodPrize.innerHTML = is1v1
      ? `Premio / victoria (<span class="cur-symbol">${currencySymbol()}</span>)`
      : `Premio / mesa (<span class="cur-symbol">${currencySymbol()}</span>)`;
  }
  if (els.simMaterialGroup) els.simMaterialGroup.classList.toggle('hidden', !is1v1);
  if (els.simStandingsSub) {
    els.simStandingsSub.textContent = is1v1
      ? 'Adicional a lo ganado por victorias'
      : 'Adicional a lo ganado por mesa';
  }
  if (els.simMatrixTitle) {
    els.simMatrixTitle.textContent = is1v1
      ? 'Premio Total por Récord (G-P)'
      : 'Premio Total por Mesas Ganadas';
  }
  if (els.simMatrixSub) {
    els.simMatrixSub.textContent = is1v1
      ? 'Victorias + bono Top Cut (neto vs entrada)'
      : 'Mesa + bono final (neto vs entrada)';
  }
  if (els.simMatrixCol0) els.simMatrixCol0.textContent = is1v1 ? 'Récord (G-P)' : 'Mesas ganadas';
  if (els.simMatrixCol2) els.simMatrixCol2.textContent = is1v1 ? 'Top Cut' : 'Finalista (2º-4º)';

  if (els.cedhPreset) {
    const prev = els.cedhPreset.value;
    const opts = is1v1
      ? [
          ['swiss_top8', 'Top 8 (35/20/25/20)'],
          ['swiss_top4', 'Top 4 (45/25/15/15)'],
          ['winner_all', 'Solo 1º (100%)'],
          ['none', 'Sin Top Cut (solo victorias)'],
        ]
      : [
          ['cedh_top4_55', 'Top 4 cEDH (55/15/15/15)'],
          ['cedh_top4_40', 'Top 4 cEDH (40/20/20/20)'],
          ['top4_classic', 'Top 4 clásico (45/25/15/15)'],
          ['winner_all', 'Solo 1º (100%)'],
        ];
    const allowed = new Set(opts.map(([v]) => v));
    if (!allowed.has(prev)) {
      els.cedhPreset.textContent = '';
      for (const [v, lbl] of opts) {
        els.cedhPreset.appendChild(new Option(lbl, v));
      }
      els.cedhPreset.value = opts[0][0];
    }
  }
}

function renderCedhSimulator() {
  syncSimulatorModeUI();
  const cur = state.currency;
  const is1v1 = simMode === '1v1';
  const res = is1v1
    ? calcSwiss1v1Distribution({
        players: parseNumInput(els.cedhPlayers) ?? 0,
        entryFee: parseNumInput(els.cedhEntry) ?? 0,
        rounds: parseNumInput(els.cedhRounds) ?? 4,
        winPrize: parseNumInput(els.cedhPodPrize),
        drawRatePct: parseNumInput(els.cedhDrawPct) ?? 0,
        distributePct: parseNumInput(els.cedhDistPct) ?? 100,
        storeMarginPct: parseNumInput(els.cedhMarginPct) ?? 0,
        extraCosts: parseNumInput(els.cedhExtra) ?? 0,
        limitedMaterialPerPlayer: parseNumInput(els.simMaterialPerPlayer) ?? 0,
        topPreset: els.cedhPreset.value || 'swiss_top8',
        roundingStep: parseNumInput(els.cedhRounding) ?? 1,
      })
    : calcCedhDistribution({
        players: parseNumInput(els.cedhPlayers) ?? 0,
        entryFee: parseNumInput(els.cedhEntry) ?? 0,
        rounds: parseNumInput(els.cedhRounds) ?? 1,
        podPrize: parseNumInput(els.cedhPodPrize),
        drawRatePct: parseNumInput(els.cedhDrawPct) ?? 0,
        distributePct: parseNumInput(els.cedhDistPct) ?? 100,
        storeMarginPct: parseNumInput(els.cedhMarginPct) ?? 0,
        extraCosts: parseNumInput(els.cedhExtra) ?? 0,
        topPreset: els.cedhPreset.value || 'cedh_top4_55',
        roundingStep: parseNumInput(els.cedhRounding) ?? 1,
      });

  if (res.bountyOverflow > 0) {
    els.cedhOverflowAlert.textContent = is1v1
      ? `Déficit por victorias: los premios por partida (${formatMoney(res.bountyPool, cur)}) superan el bote disponible (${formatMoney(res.totalPrizePool, cur)}) en ${formatMoney(res.bountyOverflow, cur)}. Reduce el premio por victoria, las rondas o sube el % a repartir.`
      : `Déficit por mesas: los premios por pod (${formatMoney(res.bountyPool, cur)}) superan el bote disponible (${formatMoney(res.totalPrizePool, cur)}) en ${formatMoney(res.bountyOverflow, cur)}. Reduce el premio por mesa, las rondas o sube el % a repartir.`;
    els.cedhOverflowAlert.classList.remove('hidden');
  } else {
    els.cedhOverflowAlert.classList.add('hidden');
  }

  els.cedhKpiRev.textContent = formatMoney(res.grossRevenue, cur);
  els.cedhKpiRevMeta.textContent = is1v1
    ? `${res.matchesPerRound} partidas/ronda${res.byesPerRound ? ` (+${res.byesPerRound} bye)` : ''} · ${res.totalMatches} totales`
    : `${res.podsPerRound} mesas/ronda · ${res.totalPods} totales`;
  els.cedhKpiBounty.textContent = formatMoney(res.bountyPool, cur);
  els.cedhKpiBountyMeta.textContent = is1v1
    ? `${res.decidedMatches} decididas × ${formatMoney(res.winPrize, cur)}`
    : `${res.wonPods} mesas decididas × ${formatMoney(res.podPrize, cur)}`;
  els.cedhKpiPos.textContent = formatMoney(res.allocatedPositionPool, cur);
  els.cedhKpiPosMeta.textContent = `Sobrante: ${formatMoney(res.remainder, cur)}`;
  els.cedhKpiProfit.textContent = formatMoney(res.storeNetProfit, cur);
  els.cedhKpiProfit.classList.toggle('positive', res.storeNetProfit > 0);
  els.cedhKpiProfit.classList.toggle('negative', res.storeNetProfit < 0);
  els.cedhKpiProfitMeta.textContent = is1v1 && res.limitedMaterialTotal > 0
    ? `Premios: ${formatMoney(res.storeRealCost, cur)} · Material: ${formatMoney(res.limitedMaterialTotal, cur)}`
    : `Coste real: ${formatMoney(res.storeRealCost, cur)} · ${res.storeMarginOnRevenuePct.toFixed(0)}% s/ingreso`;

  els.cedhStandingsTbody.textContent = '';
  for (const r of res.standingsRows) {
    const tr = document.createElement('tr');
    const cells = [
      [r.place, ''],
      [String(r.recipients), 'num'],
      [`${r.sharePct.toFixed(0)}%`, 'num'],
      [formatMoney(r.perPlayer, cur), 'num'],
      [formatMoney(r.total, cur), 'num'],
    ];
    for (const [txt, cls] of cells) {
      const td = document.createElement('td');
      if (cls) td.className = cls;
      td.textContent = txt;
      tr.appendChild(td);
    }
    els.cedhStandingsTbody.appendChild(tr);
  }

  els.cedhMatrixTbody.textContent = '';
  const fmtCell = (obj) => {
    const td = document.createElement('td');
    td.className = 'num';
    if (!obj) {
      td.textContent = '—';
      return td;
    }
    const strong = document.createElement('strong');
    strong.textContent = formatMoney(obj.total, cur);
    const sub = document.createElement('div');
    sub.className = `price-diff ${obj.net >= 0 ? 'is-save' : 'is-over'}`;
    sub.textContent = `${obj.net >= 0 ? '+' : ''}${formatMoney(obj.net, cur)}`;
    td.append(strong, sub);
    return td;
  };
  if (is1v1) {
    for (const m of res.recordMatrix) {
      const tr = document.createElement('tr');
      const tdW = document.createElement('td');
      tdW.textContent = m.record;
      tr.append(tdW, fmtCell(m.noTop), fmtCell(m.topCut), fmtCell(m.champion));
      els.cedhMatrixTbody.appendChild(tr);
    }
  } else {
    for (const m of res.winMatrix) {
      const tr = document.createElement('tr');
      const tdW = document.createElement('td');
      tdW.textContent = `${m.wins} ${m.wins === 1 ? 'mesa' : 'mesas'}`;
      tr.append(tdW, fmtCell(m.noTop), fmtCell(m.finalist), fmtCell(m.champion));
      els.cedhMatrixTbody.appendChild(tr);
    }
  }
}

function switchView(view) {
  const authed = isUserAuthenticated();
  const authedOnlyViews = new Set(['cedh', 'history', 'insights', 'leagues-beta', 'stock-beta', 'zone-beta']);
  if (!authed && authedOnlyViews.has(view)) {
    view = 'landing';
  }
  if (authed && view === 'landing') {
    view = 'designer';
  }

  activeView = view;
  const isTournamentModule = ['designer', 'cedh', 'history', 'insights'].includes(view);

  document.querySelectorAll('[data-view]').forEach((btn) => {
    const isActive = btn.dataset.view === view;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });

  document.querySelectorAll('[data-module="tournaments"]').forEach((btn) => {
    btn.classList.toggle('active', isTournamentModule);
    btn.setAttribute('aria-selected', isTournamentModule ? 'true' : 'false');
  });

  els.subnavTournaments?.classList.toggle('hidden', !(authed && isTournamentModule));
  els.btnReset?.classList.toggle('hidden', view !== 'designer');

  const viewMap = {
    landing: els.viewLanding,
    designer: els.viewDesigner,
    cedh: els.viewCedh,
    history: els.viewHistory,
    insights: els.viewInsights,
    'leagues-beta': els.viewLeaguesBeta,
    'stock-beta': els.viewStockBeta,
    'zone-beta': els.viewZoneBeta,
    tutorial: els.viewTutorial,
  };
  for (const [k, node] of Object.entries(viewMap)) {
    if (!node) continue;
    const show = k === view;
    node.classList.toggle('hidden', !show);
    if (show) {
      node.classList.remove('view-animate');
      void node.offsetWidth;
      node.classList.add('view-animate');
    }
  }

  if (view === 'designer') render();
  if (view === 'cedh') {
    if (!simModeManualOverride) {
      simMode = getFormatMeta(state.format).matchMode;
    }
    renderCedhSimulator();
  }
  if (view === 'history') refreshHistoryView();
  if (view === 'insights') refreshInsightsView();
  if (view === 'tutorial') {
    tutorialPlayer?.start();
  } else {
    tutorialPlayer?.stop();
  }
}

document.querySelectorAll('[data-view]').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

document.querySelectorAll('[data-module="tournaments"]').forEach((btn) => {
  btn.addEventListener('click', () => switchView('designer'));
});

document.querySelectorAll('[data-landing-go]').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.landingGo));
});

document.querySelectorAll('[data-landing-auth]').forEach((btn) => {
  btn.addEventListener('click', () => openAuthDialog(btn.dataset.landingAuth === 'register'));
});

async function refreshHealthStatus() {
  // Keep client auth mode synced with server without showing internal backend indicators.
  await checkBackendHealth();
}

async function refreshHistoryCount() {
  const res = await listHistory({});
  els.historyCount.textContent = String(res.items.length);
}

// --- Save Tournament Dialog ---

function updateSavePreview() {
  const actual = Math.max(0, Math.floor(Number(els.saveActual.value) || 0));
  const selectedFmt = els.saveFormat?.value || state.format || 'commander';
  const sim = calcTournament(
    getCalcInput({
      format: selectedFmt,
      players: actual,
    })
  );
  const cur = sim.currency;
  els.savePreviewBox.innerHTML = `
    <div class="save-preview-grid">
      <div><span>Entrada</span><strong>${formatMoney(sim.entryFee, cur)}</strong></div>
      <div><span>Recaudación real</span><strong>${formatMoney(sim.actualRevenue, cur)}</strong></div>
      <div><span>Coste total</span><strong>${formatMoney(sim.totalCost, cur)}</strong></div>
      <div><span>Beneficio neto</span><strong class="${
        sim.actualProfit >= 0 ? 'is-pos' : 'is-neg'
      }">${formatMoney(sim.actualProfit, cur)}</strong></div>
      <div><span>Apalancamiento</span><strong>${sim.prizeLeverageRatio.toFixed(2)}x</strong></div>
      <div><span>Feel-Good</span><strong>${sim.feelGoodPct.toFixed(0)}%</strong></div>
    </div>
  `;
}

els.btnOpenSave.addEventListener('click', () => {
  const today = new Date().toISOString().slice(0, 10);
  const meta = getFormatMeta(state.format);
  els.saveDate.value = today;
  if (els.saveFormat) els.saveFormat.value = meta.id;
  if (els.saveEventType) els.saveEventType.value = state.eventType || meta.defaultEventType || 'weekly';
  if (!els.saveName.value.trim()) {
    els.saveName.value = `Torneo ${meta.label}`;
  }
  els.savePlanned.value = String(state.players);
  els.saveActual.value = String(simulatedPlayers ?? state.players);
  updateSavePreview();
  if (typeof els.saveDialog.showModal === 'function') {
    els.saveDialog.showModal();
  }
});

els.saveActual.addEventListener('input', updateSavePreview);
els.saveFormat?.addEventListener('change', updateSavePreview);
els.saveDialogClose.addEventListener('click', () => els.saveDialog.close());
els.saveDialog.addEventListener('click', (e) => {
  if (e.target === els.saveDialog) els.saveDialog.close();
});

els.saveForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const actualPlayers = Math.max(0, Math.floor(Number(els.saveActual.value) || 0));
  const plannedPlayers = Math.max(0, Math.floor(Number(els.savePlanned.value) || 0));
  const selectedFmt = els.saveFormat?.value || state.format || 'commander';
  const payload = {
    name: els.saveName.value.trim(),
    playedAt: els.saveDate.value,
    format: selectedFmt,
    eventType: els.saveEventType.value,
    plannedPlayers,
    actualPlayers,
    tags: els.saveTags.value,
    notes: els.saveNotes.value,
    config: {
      ...state,
      format: selectedFmt,
      players: actualPlayers,
    },
  };
  try {
    await saveTournament(payload);
    els.saveDialog.close();
    els.saveName.value = '';
    els.saveTags.value = '';
    els.saveNotes.value = '';
    showToast('Torneo guardado en tu historial.');
    await refreshHistoryCount();
    if (activeView === 'history') refreshHistoryView();
    if (activeView === 'insights') refreshInsightsView();
  } catch (err) {
    showToast(err?.message || 'Inicia sesión para guardar torneos.');
  }
});

// --- History View ---

async function refreshHistoryView() {
  const fmtVal = els.histFormat?.value || 'all';
  const filters = {
    format: fmtVal !== 'all' ? fmtVal : undefined,
    eventType: els.histEventType.value,
    from: els.histFrom.value,
    to: els.histTo.value,
    q: els.histQ.value.trim(),
  };
  const { items } = await listHistory(filters);
  cachedHistoryItems = items;
  if (
    fmtVal === 'all' &&
    filters.eventType === 'all' &&
    !filters.from &&
    !filters.to &&
    !filters.q
  ) {
    els.historyCount.textContent = String(items.length);
  }

  const hasItems = items.length > 0;
  els.historyEmpty.classList.toggle('hidden', hasItems);
  els.historyTableWrap.classList.toggle('hidden', !hasItems);
  els.historyTbody.textContent = '';

  for (const item of items) {
    const tr = document.createElement('tr');
    const cur = item.currency || item.config?.currency || 'eur';
    const m = item.metrics || calcTournament(item.config || item);
    const actual = item.actualPlayers ?? item.config?.players ?? 0;
    const planned = item.plannedPlayers ?? actual;
    const delta = actual - planned;

    // Date
    const tdDate = document.createElement('td');
    tdDate.className = 'hist-date';
    tdDate.textContent = item.playedAt || '—';
    tr.appendChild(tdDate);

    // Name + badges
    const tdName = document.createElement('td');
    const titleEl = document.createElement('div');
    titleEl.className = 'prize-name';
    titleEl.textContent = item.name || 'Torneo';
    const sub = document.createElement('div');
    sub.className = 'prize-sub';

    const fmtBadge = document.createElement('span');
    fmtBadge.className = 'badge badge-scryfall';
    fmtBadge.textContent = String(item.format || 'modern').toUpperCase();
    const evtBadge = document.createElement('span');
    evtBadge.className = 'badge badge-neutral';
    evtBadge.textContent = String(item.eventType || 'weekly').toUpperCase();
    sub.append(fmtBadge, evtBadge);

    if (Array.isArray(item.tags)) {
      for (const t of item.tags.slice(0, 3)) {
        const tagBadge = document.createElement('span');
        tagBadge.className = 'badge badge-tag';
        tagBadge.textContent = `#${t}`;
        sub.appendChild(tagBadge);
      }
    }
    tdName.append(titleEl, sub);
    tr.appendChild(tdName);

    // Attendance
    const tdAtt = document.createElement('td');
    const attWrap = document.createElement('div');
    attWrap.className = 'hist-att';
    attWrap.textContent = `${actual} / ${planned}`;
    if (delta !== 0) {
      const dBadge = document.createElement('span');
      dBadge.className = `badge ${delta > 0 ? 'badge-pos' : 'badge-missing'}`;
      dBadge.textContent = `${delta > 0 ? '+' : ''}${delta}`;
      attWrap.appendChild(dBadge);
    }
    tdAtt.appendChild(attWrap);
    tr.appendChild(tdAtt);

    // Entry
    const tdEntry = document.createElement('td');
    tdEntry.className = 'num';
    tdEntry.textContent = formatMoney(m.entryFee || 0, cur);
    tr.appendChild(tdEntry);

    // Cost vs PVP
    const tdCost = document.createElement('td');
    tdCost.className = 'num';
    const costVal = document.createElement('div');
    costVal.textContent = formatMoney(m.totalCost || 0, cur);
    const pvpSub = document.createElement('div');
    pvpSub.className = 'hist-sub-num';
    pvpSub.textContent = `PVP ${formatMoney(m.prizeMarket || m.prizeMarketTotal || 0, cur)}`;
    tdCost.append(costVal, pvpSub);
    tr.appendChild(tdCost);

    // Net Profit
    const tdNet = document.createElement('td');
    tdNet.className = 'num';
    const net = Number.isFinite(m.netProfit) ? m.netProfit : m.actualProfit || 0;
    const netVal = document.createElement('div');
    netVal.className = net >= 0 ? 'is-pos' : 'is-neg';
    netVal.textContent = formatMoney(net, cur);
    const marginSub = document.createElement('div');
    marginSub.className = 'hist-sub-num';
    marginSub.textContent = `Margen ${(m.profitMarginPct || 0).toFixed(0)}%`;
    tdNet.append(netVal, marginSub);
    tr.appendChild(tdNet);

    // Actions
    const tdAct = document.createElement('td');
    const actWrap = document.createElement('div');
    actWrap.className = 'hist-actions';

    const btnLoad = document.createElement('button');
    btnLoad.type = 'button';
    btnLoad.className = 'mac-btn mac-btn-secondary mac-btn-sm';
    btnLoad.textContent = 'Cargar plantilla';
    btnLoad.addEventListener('click', () => {
      if (item.config && typeof item.config === 'object') {
        const nextFormat = String(item.format || item.config.format || 'commander').toLowerCase();
        const safeMeta = getFormatMeta(nextFormat);
        state = {
          ...defaultState(),
          ...item.config,
          format: safeMeta.id,
          eventType: String(item.eventType || safeMeta.defaultEventType || 'weekly'),
          profitMode: migrateProfitMode(item.config.profitMode),
          limitedUnitsPerPlayer:
            item.config.limitedUnitsPerPlayer ?? safeMeta.limitedDefaults?.unitsPerPlayer ?? 3,
          limitedUnitCost:
            item.config.limitedUnitCost ?? safeMeta.limitedDefaults?.unitCost ?? 3.4,
          limitedExtraPerPlayer: item.config.limitedExtraPerPlayer ?? 0,
          prizes: Array.isArray(item.config.prizes)
            ? item.config.prizes.map((p) => ({ ...p, id: p.id || makeId() }))
            : [],
        };
        if (state.profitMode === 'fixed-prizes') {
          creditAutoApplied = false;
          state.prizes = state.prizes.filter((p) => !p.fromSimulator);
        }
        examplePoolsLoadedFor = '';
        render();
        if (isUserAuthenticated()) ensureExamplePoolsLoaded();
        switchView('designer');
        showToast(`Plantilla "${item.name}" cargada`);
      }
    });

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn-icon';
    btnDel.textContent = '×';
    btnDel.title = `Eliminar ${item.name}`;
    btnDel.setAttribute('aria-label', `Eliminar ${item.name}`);
    btnDel.addEventListener('click', async () => {
      const itemId = item.id || item._id;
      const res = await deleteHistoryItem(itemId);
      if (!res || !res.ok) {
        showToast(res?.error || 'No se pudo eliminar el torneo.');
        return;
      }
      showToast('Torneo eliminado');
      await refreshHistoryCount();
      refreshHistoryView();
    });

    actWrap.append(btnLoad, btnDel);
    tdAct.appendChild(actWrap);
    tr.appendChild(tdAct);

    els.historyTbody.appendChild(tr);
  }
}

[els.histFormat, els.histEventType, els.histFrom, els.histTo].filter(Boolean).forEach((el) => {
  el.addEventListener('change', refreshHistoryView);
});
els.histQ.addEventListener('input', refreshHistoryView);

els.btnExportHistory.addEventListener('click', () => {
  exportHistoryJson(cachedHistoryItems);
  showToast('Historial exportado a JSON');
});

// --- Insights View ---

async function refreshInsightsView() {
  const fmtVal = els.insFormat?.value || 'all';
  const res = await fetchInsightsData({
    currency: state.currency,
    format: fmtVal !== 'all' ? fmtVal : undefined,
    eventType: els.insEventType.value,
    from: els.insFrom.value,
    to: els.insTo.value,
  });

  const { insights } = res;

  if (insights.excludedOtherCurrency > 0) {
    const otherCur = state.currency === 'eur' ? 'USD' : 'EUR';
    els.insightsCurrencyWarn.textContent = `Se excluyeron ${insights.excludedOtherCurrency} torneo(s) en ${otherCur} al calcular las métricas en ${state.currency.toUpperCase()}.`;
    els.insightsCurrencyWarn.classList.remove('hidden');
  } else {
    els.insightsCurrencyWarn.classList.add('hidden');
  }

  const t = insights.totals || {};
  const hasData = (t.tournamentCount || 0) > 0;
  els.insightsEmpty.classList.toggle('hidden', hasData);
  els.insightsBody.classList.toggle('hidden', !hasData);
  if (!hasData) return;

  const cur = insights.currency || state.currency;

  els.insKpiProfit.textContent = formatMoney(t.totalNetProfit || 0, cur);
  els.insKpiProfit.classList.toggle('positive', (t.totalNetProfit || 0) > 0);
  els.insKpiProfit.classList.toggle('negative', (t.totalNetProfit || 0) < 0);
  els.insKpiProfitMeta.textContent = `Media: ${formatMoney(t.avgProfitPerTournament || 0, cur)} / torneo`;

  els.insKpiPlayers.textContent = `${t.totalPlayers || 0} jug.`;
  const attDelta = Number(t.avgAttendanceDelta || 0);
  els.insKpiPlayersMeta.textContent = `Media: ${(t.avgPlayers || 0).toFixed(1)} · Δ ${
    attDelta > 0 ? '+' : ''
  }${attDelta.toFixed(1)} vs plan`;

  els.insKpiPerPlayer.textContent = formatMoney(t.avgProfitPerPlayer || 0, cur);
  els.insKpiPerPlayerMeta.textContent = `${t.tournamentCount} ${
    t.tournamentCount === 1 ? 'torneo analizado' : 'torneos analizados'
  }`;

  els.insKpiSavings.textContent = formatMoney(t.totalSavings || 0, cur);
  els.insKpiSavingsMeta.textContent = `Apalancamiento medio: ${(t.overallLeverageRatio || 1).toFixed(2)}x`;

  els.insKpiStock.textContent = `${formatMoney(
    t.totalDeadStockLiquidatedCost || 0,
    cur
  )} / ${formatMoney(t.totalDeadStockLiquidatedMarket || 0, cur)}`;
  els.insKpiStockMeta.textContent = `Vales reinvertidos: ${formatMoney(
    t.totalVoucherReinvestedMarket || 0,
    cur
  )} PVP`;

  els.insKpiFeelgood.textContent = `${(t.avgFeelGoodPct || 0).toFixed(0)}%`;
  els.insKpiFeelgoodMeta.textContent = `RTP percibido medio: ${(t.avgPlayerReturnPct || 0).toFixed(1)}%`;

  renderTimelineChart(els.insightsTimelineChart, insights.timeline || [], cur);
  renderFormatRanking(els.insightsFormatRanking, insights.byFormat || [], cur);
  renderPrizeMixChart(els.insightsPrizeMix, insights.prizeMix || {}, cur);

  els.insightsRecommendations.textContent = '';
  const recs = Array.isArray(insights.recommendations) ? insights.recommendations : [];
  if (recs.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'Todo en orden: tus métricas están equilibradas.';
    els.insightsRecommendations.appendChild(li);
  } else {
    for (const rec of recs) {
      const li = document.createElement('li');
      const isWarn = rec.includes('Alerta') || rec.includes('debajo');
      const icon = document.createElement('span');
      icon.className = `rec-icon${isWarn ? ' is-warn' : ''}`;
      icon.innerHTML = sfIcon(isWarn ? 'alert' : 'bulb');
      const txt = document.createElement('span');
      txt.textContent = rec;
      li.append(icon, txt);
      els.insightsRecommendations.appendChild(li);
    }
  }
}

[els.insFormat, els.insEventType, els.insFrom, els.insTo].filter(Boolean).forEach((el) => {
  el.addEventListener('change', refreshInsightsView);
});

els.btnAdviceStaples.addEventListener('click', () => {
  if (!lastProfitAdvice) return;
  state.stapleMin = lastProfitAdvice.stapleRange.min;
  state.stapleMax = lastProfitAdvice.stapleRange.max;
  els.staplesMin.value = String(state.stapleMin);
  els.staplesMax.value = String(state.stapleMax);
  saveState();
  activeAddTab = 'staples';
  document
    .querySelectorAll('[data-add-tab]')
    .forEach((b) => b.classList.toggle('active', b.dataset.addTab === 'staples'));
  els.tabCard.classList.add('hidden');
  els.tabStaples.classList.remove('hidden');
  els.tabVoucher.classList.add('hidden');
  els.tabRaffle.classList.add('hidden');
  loadStaples();
  els.tabStaples.scrollIntoView({ behavior: 'smooth', block: 'center' });
});

// Collapsible sections
els.btnToggleVsim?.addEventListener('click', () => {
  vsimCollapsed = !vsimCollapsed;
  renderVoucherSimulator(calcTournament(getCalcInput()));
});

els.btnToggleTiersSection?.addEventListener('click', () => {
  tiersSectionCollapsed = !tiersSectionCollapsed;
  els.prizePanelsBody?.classList.toggle('hidden', tiersSectionCollapsed);
  $('prize-panels-section')?.classList.toggle('is-collapsed', tiersSectionCollapsed);
  els.btnToggleTiersSection.setAttribute('aria-expanded', tiersSectionCollapsed ? 'false' : 'true');
});

els.vsimPreset?.addEventListener('change', () => {
  const preset = els.vsimPreset.value || 'top4';
  if (preset !== 'custom') {
    seedVsimSharesFromPreset(preset, state.players);
  }
  render();
});

els.btnVsimAddRow?.addEventListener('click', () => {
  const place = suggestNextPlaceLabel();
  const recipients = getPlaceMultiplier(place, state.players);
  vsimCustomShares.push({ place, recipients, sharePct: 10 });
  els.vsimPreset.value = 'custom';
  render();
});

els.btnVsimNormalize?.addEventListener('click', () => {
  const total = vsimCustomShares.reduce((s, r) => s + (Number(r.sharePct) || 0), 0);
  if (total <= 0) return;
  let running = 0;
  vsimCustomShares.forEach((r, i) => {
    if (i === vsimCustomShares.length - 1) {
      r.sharePct = Math.max(0, Math.round((100 - running) * 10) / 10);
    } else {
      r.sharePct = Math.round(((Number(r.sharePct) || 0) / total) * 1000) / 10;
      running += r.sharePct;
    }
  });
  els.vsimPreset.value = 'custom';
  render();
  showToast('Porcentajes normalizados al 100%.');
});

[els.vsimDistPct, els.vsimMargin, els.vsimRounding].forEach((el) => {
  if (!el) return;
  const handler = () => render();
  el.addEventListener('input', handler);
  el.addEventListener('change', handler);
});

els.btnClearAutoVouchers?.addEventListener('click', () => {
  creditAutoApplied = false;
  lastCreditEq = null;
  state.prizes = state.prizes.filter((p) => !p.fromSimulator);
  render();
  showToast('Vales automáticos eliminados.');
});

els.btnApplyVouchers.addEventListener('click', () => {
  if (state.profitMode === 'fixed-prizes') {
    creditAutoApplied = false;
    state.prizes = state.prizes.filter((p) => !p.fromSimulator);
    const derivedEntryFee = calcTournament(getCalcInput()).entryFee;
    const { eq } = computeCreditEquilibrium(derivedEntryFee);
    const effectivePlayers = simulatedPlayers !== null ? simulatedPlayers : state.players;
    const staticItems = buildCreditPrizeItems(
      eq.sim.rows,
      eq.storeMarginPct,
      state.currency,
      effectivePlayers
    ).map((item) => ({
      ...item,
      id: makeId(),
      fromSimulator: false,
      marginPct: 0,
    }));

    if (staticItems.length === 0) {
      showToast('No hay crédito disponible para añadir vales.');
      render();
      return;
    }

    state.prizes = [...state.prizes, ...staticItems];
    saveState();
    showToast(
      `${staticItems.length} ${staticItems.length === 1 ? 'vale añadido' : 'vales añadidos'} como premios editables (${eq.distributePct}% recaudado − no-vale).`
    );
    render();
    return;
  }

  creditAutoApplied = true;
  render();
  const count = lastCreditEq?.sim?.rows?.filter((r) => r.perPlayerFace > 0).length || 0;
  const distPct = lastCreditEq?.distributePct ?? 100;
  showToast(
    `Vales automáticos activos (${count} tramos · ${distPct}% recaudado − no-vale).`
  );
});

document.querySelectorAll('[data-sim-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    simMode = btn.dataset.simMode === '1v1' ? '1v1' : 'pod4';
    simModeManualOverride = true;
    renderCedhSimulator();
  });
});

[
  els.cedhPlayers,
  els.cedhEntry,
  els.cedhRounds,
  els.cedhPodPrize,
  els.cedhDrawPct,
  els.cedhDistPct,
  els.cedhMarginPct,
  els.cedhExtra,
  els.simMaterialPerPlayer,
  els.cedhPreset,
  els.cedhRounding,
].filter(Boolean).forEach((el) => {
  el.addEventListener('input', renderCedhSimulator);
  el.addEventListener('change', renderCedhSimulator);
});

els.btnCedhMatchEntry.addEventListener('click', () => {
  els.cedhPodPrize.value = els.cedhEntry.value;
  renderCedhSimulator();
});

els.btnCedhImport.addEventListener('click', () => {
  const cur = calcTournament(getCalcInput());
  const meta = getFormatMeta(state.format);
  simMode = meta.matchMode;
  simModeManualOverride = false;
  const struct = calcMatchStructure(cur.basePlayers || 16, meta.id);
  els.cedhPlayers.value = String(Math.max(meta.matchMode === '1v1' ? 2 : 4, cur.basePlayers || 16));
  els.cedhEntry.value = cur.entryFee.toFixed(2);
  els.cedhRounds.value = String(Math.max(1, struct.recommendedRounds || 3));
  els.cedhPodPrize.value =
    meta.matchMode === '1v1'
      ? (cur.entryFee * 0.25).toFixed(2)
      : cur.entryFee.toFixed(2);
  els.cedhExtra.value = String(cur.extraCosts || 0);
  if (els.simMaterialPerPlayer) {
    els.simMaterialPerPlayer.value = String(cur.limitedMaterialPerPlayer || 0);
  }
  renderCedhSimulator();
  showToast('Datos importados de la calculadora.');
});

document.querySelectorAll('[data-quick-tier]').forEach((btn) => {
  btn.addEventListener('click', () => addTierTarget(btn.dataset.quickTier));
});

const handleAddCustomTier = (inputEl) => {
  const n = Math.floor(Number(inputEl.value) || 0);
  if (n < 2) {
    inputEl.focus();
    showToast('Introduce un mínimo de 2 jugadores.');
    return;
  }
  inputEl.value = '';
  addTierTarget(n);
};

els.btnAddTier.addEventListener('click', () => handleAddCustomTier(els.inputNewTier));
els.btnComposerAddTier.addEventListener('click', () => handleAddCustomTier(els.composerNewTier));

[els.inputNewTier, els.composerNewTier].forEach((inp) => {
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddCustomTier(inp);
    }
  });
});

// --- Firebase Auth Dialog ---
const authEls = {
  openBtn: $('btn-auth-open'),
  dialog: $('auth-dialog'),
  title: $('auth-dialog-title'),
  closeBtn: $('auth-dialog-close'),
  signedInPanel: $('auth-signed-in-panel'),
  signedOutPanel: $('auth-signed-out-panel'),
  userLabel: $('auth-user-label'),
  logoutBtn: $('btn-auth-logout'),
  googleBtn: $('btn-auth-google'),
  form: $('auth-email-form'),
  nameGroup: $('auth-name-group'),
  nameInput: $('auth-name'),
  emailInput: $('auth-email'),
  passwordInput: $('auth-password'),
  errorEl: $('auth-error'),
  submitBtn: $('btn-auth-submit'),
  toggleModeBtn: $('btn-auth-toggle-mode'),
};

const iamEls = {
  workspaceWrap: $('iam-workspace-wrap'),
  workspaceSelect: $('iam-workspace-select'),
  workspaceHint: $('iam-workspace-hint'),
  addForm: $('iam-add-form'),
  emailInput: $('iam-email-input'),
  roleSelect: $('iam-role-select'),
  statusMsg: $('iam-status-msg'),
  membersList: $('iam-members-list'),
};

function showIamStatus(msg = '', isError = true) {
  if (!iamEls.statusMsg) return;
  if (!msg) {
    iamEls.statusMsg.textContent = '';
    iamEls.statusMsg.classList.add('hidden');
    return;
  }
  iamEls.statusMsg.textContent = msg;
  iamEls.statusMsg.classList.toggle('iam-ok', !isError);
  iamEls.statusMsg.classList.remove('hidden');
}

function renderIamMembers(members = []) {
  if (!iamEls.membersList) return;
  iamEls.membersList.textContent = '';
  if (members.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'iam-empty field-hint';
    empty.textContent = 'Solo tú tienes acceso a tu cuenta.';
    iamEls.membersList.appendChild(empty);
    return;
  }
  for (const m of members) {
    const li = document.createElement('li');
    li.className = 'iam-member-row';

    const info = document.createElement('div');
    info.className = 'iam-member-info';
    const emailEl = document.createElement('span');
    emailEl.className = 'iam-member-email';
    emailEl.textContent = m.email || '';
    info.appendChild(emailEl);

    const actions = document.createElement('div');
    actions.className = 'iam-member-actions';

    const sel = document.createElement('select');
    sel.className = 'mac-select iam-role-mini';
    sel.setAttribute('aria-label', `Permisos de ${m.email || 'colaborador'}`);
    for (const [val, label] of [
      ['viewer', 'Solo lectura'],
      ['editor', 'Editor'],
    ]) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      if (m.role === val) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.addEventListener('change', async () => {
      const res = await updateAccountMemberRole(m.id, sel.value);
      if (!res.ok) {
        showIamStatus(res.error || 'No se pudo cambiar el rol.', true);
        await refreshIamPanel();
      } else {
        showIamStatus(`Permisos actualizados para ${m.email}.`, false);
      }
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'mac-btn mac-btn-secondary mac-btn-sm';
    delBtn.textContent = 'Revocar';
    delBtn.addEventListener('click', async () => {
      const res = await removeAccountMember(m.id);
      if (!res.ok) {
        showIamStatus(res.error || 'No se pudo revocar el acceso.', true);
      } else {
        showIamStatus(`Acceso revocado para ${m.email}.`, false);
        await refreshIamPanel();
      }
    });

    actions.appendChild(sel);
    actions.appendChild(delBtn);
    li.appendChild(info);
    li.appendChild(actions);
    iamEls.membersList.appendChild(li);
  }
}

async function refreshIamPanel() {
  const user = getCurrentUser();
  if (!user) return;
  showIamStatus('');

  const [workspaces, membersRes] = await Promise.all([
    fetchWorkspaces(),
    fetchAccountMembers(),
  ]);

  if (iamEls.workspaceWrap && iamEls.workspaceSelect) {
    iamEls.workspaceSelect.textContent = '';
    const currentWsUid = getActiveWorkspaceUid();
    if (currentWsUid && !workspaces.some((ws) => !ws.isOwn && ws.ownerUid === currentWsUid)) {
      setActiveWorkspaceUid('');
      cachedHistoryItems = [];
      showIamStatus('Ya no tienes acceso a la cuenta compartida anterior; volviste a tu cuenta.', true);
      refreshHistoryCount();
      if (activeView === 'history') refreshHistoryView();
      if (activeView === 'insights') refreshInsightsView();
    }
    const hasShared = workspaces.length > 1;
    iamEls.workspaceWrap.classList.toggle('hidden', !hasShared);
    const activeUid = getActiveWorkspaceUid() || user.uid;
    let activeWs = null;
    for (const ws of workspaces) {
      const opt = document.createElement('option');
      opt.value = ws.isOwn ? '' : ws.ownerUid;
      const roleTag = ws.isOwn ? 'Propietario' : ws.role === 'editor' ? 'Editor' : 'Solo lectura';
      opt.textContent = `${ws.isOwn ? 'Mi cuenta' : ws.ownerName || ws.ownerEmail} (${roleTag})`;
      if ((ws.isOwn && !getActiveWorkspaceUid()) || ws.ownerUid === activeUid) {
        opt.selected = true;
        activeWs = ws;
      }
      iamEls.workspaceSelect.appendChild(opt);
    }
    if (iamEls.workspaceHint) {
      if (activeWs && !activeWs.isOwn) {
        iamEls.workspaceHint.textContent = `Operando en la cuenta compartida de ${activeWs.ownerEmail || activeWs.ownerName} como ${activeWs.role === 'editor' ? 'editor' : 'solo lectura'}.`;
        iamEls.workspaceHint.classList.remove('hidden');
      } else {
        iamEls.workspaceHint.textContent = '';
        iamEls.workspaceHint.classList.add('hidden');
      }
    }
  }

  renderIamMembers(membersRes.members || []);
}

let authRegisterMode = false;

function showAuthError(msg = '') {
  if (!authEls.errorEl) return;
  if (!msg) {
    authEls.errorEl.textContent = '';
    authEls.errorEl.classList.add('hidden');
  } else {
    authEls.errorEl.textContent = msg;
    authEls.errorEl.classList.remove('hidden');
  }
}

function openAuthDialog(registerMode = false) {
  if (!firebaseAuthEnabled) {
    showToast('El servicio de cuentas no está disponible temporalmente.');
    return;
  }
  showAuthError('');
  setAuthFormMode(Boolean(registerMode));
  updateAuthUI(getCurrentUser());
  if (getCurrentUser()) refreshIamPanel();
  authEls.dialog?.showModal();
}

function updateAuthUI(user) {
  if (!authEls.openBtn) return;
  if (user) {
    const label = user.displayName || user.email || 'Cuenta';
    const shortLabel = label.length > 18 ? `${label.slice(0, 16)}…` : label;
    authEls.openBtn.textContent = shortLabel;
    authEls.openBtn.className = 'mac-btn mac-btn-toolbar';
    authEls.openBtn.title = `Sesión iniciada: ${user.email || label}`;
    if (authEls.userLabel) authEls.userLabel.textContent = user.email || label;
    if (authEls.title) authEls.title.textContent = 'Tu cuenta';
    authEls.signedInPanel?.classList.remove('hidden');
    authEls.signedOutPanel?.classList.add('hidden');
  } else {
    authEls.openBtn.textContent = 'Iniciar sesión';
    authEls.openBtn.className = 'mac-btn mac-btn-primary';
    authEls.openBtn.title = 'Inicia sesión para guardar tus torneos y desbloquear todas las herramientas';
    if (authEls.title) authEls.title.textContent = authRegisterMode ? 'Crear cuenta' : 'Iniciar sesión';
    authEls.signedInPanel?.classList.add('hidden');
    authEls.signedOutPanel?.classList.remove('hidden');
  }
}

function setAuthFormMode(isRegister) {
  authRegisterMode = Boolean(isRegister);
  authEls.nameGroup?.classList.toggle('hidden', !authRegisterMode);
  if (authEls.submitBtn) authEls.submitBtn.textContent = authRegisterMode ? 'Crear cuenta' : 'Entrar';
  if (authEls.toggleModeBtn) {
    authEls.toggleModeBtn.textContent = authRegisterMode ? 'Ya tengo cuenta' : 'Crear cuenta';
  }
  if (authEls.title && !getCurrentUser()) {
    authEls.title.textContent = authRegisterMode ? 'Crear cuenta' : 'Iniciar sesión';
  }
  showAuthError('');
}

const THEME_STORAGE_KEY = 'commander-calc-theme';
let tutorialPlayer = null;
const btnThemeToggle = $('btn-theme-toggle');
const themeToggleLabel = $('theme-toggle-label');

function normalizeTheme(themeName) {
  if (themeName === 'space-marines' || themeName === 'light') {
    return 'space-marines';
  }
  return 'chaos';
}

function getCurrentTheme() {
  return document.documentElement.dataset.theme === 'space-marines' ? 'space-marines' : 'chaos';
}

function applyTheme(themeName = 'chaos') {
  const safeTheme = normalizeTheme(themeName);
  if (safeTheme === 'chaos') {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = 'space-marines';
  }
  const isDark = safeTheme === 'chaos';
  if (btnThemeToggle) {
    btnThemeToggle.setAttribute('aria-pressed', isDark ? 'true' : 'false');
    btnThemeToggle.title = isDark
      ? 'Cambiar a modo claro (Marines Espaciales)'
      : 'Cambiar a modo oscuro (El Caos)';
  }
  if (themeToggleLabel) {
    themeToggleLabel.textContent = isDark ? 'Oscuro' : 'Claro';
  }
}

function loadLocalTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    applyTheme(saved || 'chaos');
  } catch {
    applyTheme('chaos');
  }
}

async function loadUserTheme() {
  if (!getCurrentUser()) {
    loadLocalTheme();
    return;
  }
  const profile = await fetchProfile();
  const savedTheme = profile?.preferences?.theme;
  if (savedTheme) {
    const next = normalizeTheme(savedTheme);
    applyTheme(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  } else {
    loadLocalTheme();
  }
}

btnThemeToggle?.addEventListener('click', async () => {
  const next = getCurrentTheme() === 'chaos' ? 'space-marines' : 'chaos';
  applyTheme(next);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // ignore storage errors
  }
  if (getCurrentUser()) {
    await saveProfile({ preferences: { theme: next } });
  }
});

async function setupCloudAuth() {
  const config = await fetchPublicConfig();
  if (!config || !config.firebase) {
    firebaseAuthEnabled = false;
    authEls.openBtn?.classList.add('hidden');
    applyAuthModeUI();
    await refreshHealthStatus();
    await refreshHistoryCount();
    return;
  }

  firebaseAuthEnabled = true;
  authEls.openBtn?.classList.remove('hidden');
  setAuthTokenProvider(getIdToken);

  let prevUid = null;
  onAuthUserChanged((user) => {
    const nextUid = user ? user.uid : null;
    updateAuthUI(user);

    if (prevUid && !nextUid) {
      // Signed out: wipe any cached user records from memory & local storage
      setActiveWorkspaceUid('');
      clearLocalSessionCache();
      cachedHistoryItems = [];
      els.historyCount.textContent = '0';
      state = { ...defaultState(), profitMode: 'fixed' };
      creditAutoApplied = false;
      lastCreditEq = null;
      activeView = 'landing';
      loadLocalTheme();
    } else if (!prevUid && nextUid) {
      if (activeView === 'landing') activeView = 'designer';
      loadUserTheme();
    }
    prevUid = nextUid;

    applyAuthModeUI();
    refreshHealthStatus();
    if (user) {
      refreshHistoryCount();
      if (activeView === 'history') refreshHistoryView();
      if (activeView === 'insights') refreshInsightsView();
    } else {
      els.historyCount.textContent = '0';
    }
  });

  await initFirebaseAuth(config.firebase);

  authEls.openBtn?.addEventListener('click', () => openAuthDialog(false));

  authEls.closeBtn?.addEventListener('click', () => authEls.dialog?.close());

  authEls.toggleModeBtn?.addEventListener('click', () => {
    setAuthFormMode(!authRegisterMode);
  });

  authEls.googleBtn?.addEventListener('click', async () => {
    showAuthError('');
    try {
      await signInWithGoogle();
      authEls.dialog?.close();
      showToast('Sesión iniciada con Google.');
    } catch (err) {
      showAuthError(formatAuthError(err));
    }
  });

  authEls.form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthError('');
    const email = authEls.emailInput?.value.trim() || '';
    const password = authEls.passwordInput?.value || '';
    const displayName = authEls.nameInput?.value.trim() || '';
    try {
      if (authRegisterMode) {
        await registerWithEmail(email, password, displayName);
        showToast('Cuenta creada correctamente.');
      } else {
        await signInWithEmail(email, password);
        showToast('Sesión iniciada.');
      }
      authEls.dialog?.close();
    } catch (err) {
      showAuthError(formatAuthError(err));
    }
  });

  authEls.logoutBtn?.addEventListener('click', async () => {
    setActiveWorkspaceUid('');
    await signOutUser();
    authEls.dialog?.close();
    showToast('Sesión cerrada.');
  });

  iamEls.workspaceSelect?.addEventListener('change', async () => {
    const nextUid = iamEls.workspaceSelect.value || '';
    setActiveWorkspaceUid(nextUid);
    cachedHistoryItems = [];
    await refreshIamPanel();
    await refreshHistoryCount();
    if (activeView === 'history') await refreshHistoryView();
    if (activeView === 'insights') await refreshInsightsView();
    showToast(nextUid ? 'Cambiado a cuenta compartida.' : 'Volviste a tu cuenta propia.');
  });

  iamEls.addForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showIamStatus('');
    const email = iamEls.emailInput?.value.trim() || '';
    const role = iamEls.roleSelect?.value || 'viewer';
    if (!email) return;
    const res = await addAccountMember({ email, role });
    if (!res.ok) {
      showIamStatus(res.error || 'No se pudo añadir el acceso.', true);
      return;
    }
    if (iamEls.emailInput) iamEls.emailInput.value = '';
    showIamStatus(`Acceso concedido a ${email}.`, false);
    await refreshIamPanel();
  });
}

// Boot
loadLocalTheme();
initCustomDatepickers();
tutorialPlayer = createTutorialPlayer({
  isAuthenticatedFn: () => isUserAuthenticated(),
  onGoCalculator: () => switchView('designer'),
  onOpenRegister: () => openAuthDialog(true),
});
applyAuthModeUI();
updateVoucherLiveHint();
updateRaffleLiveHint();
renderSavedCards();
setupCloudAuth();
