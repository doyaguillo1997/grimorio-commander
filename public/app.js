import {
  TOURNAMENT_FORMATS,
  buildCreditPrizeItems,
  calcMatchStructure,
  calcPrizeUnitPrice,
  calcTournament,
  calcVoucherDistribution,
  copyTierPrizes,
  formatMoney,
  getFormatMeta,
  getMarketPrice,
  getPlaceMultiplier,
  solveCreditTournamentEquilibrium,
} from './calc.mjs';
import {
  renderBreakEvenChart,
  renderPayoutChart,
} from './charts.js';
import {
  API_BASE,
  activateStoreProfile,
  addAccountMember,
  addTournamentRegistration,
  checkBackendHealth,
  checkOrganizationSlug,
  clearLocalSessionCache,
  confirmDomainEmailVerification,
  confirmGooglePhoneVerification,
  deleteHistoryItem,
  exportHistoryJson,
  fetchAccountMembers,
  fetchAccountOrganizationFull,
  fetchInsightsData,
  fetchOrganizationProfile,
  fetchProfile,
  fetchPublicConfig,
  fetchStorePlayers,
  fetchStoreVerification,
  fetchTournamentById,
  fetchTournamentQr,
  fetchTournamentRegistrations,
  fetchWorkspaces,
  getActiveWorkspaceUid,
  getCachedPublicConfig,
  isCloudAuthRequired,
  listHistory,
  regenerateTournamentQr,
  removeAccountMember,
  removeTournamentRegistration,
  requestDomainEmailVerification,
  requestGooglePhoneVerification,
  saveProfile,
  saveTournament,
  setActiveWorkspaceUid,
  setAuthTokenProvider,
  startSocialDmVerification,
  submitSocialDmVerification,
  updateAccountMemberRole,
  updateOrganizationProfile,
  updateStoreProfile,
  updateTournament,
  updateTournamentRegistration,
  updateTournamentRules,
  updateTournamentStatus,
  updateTournamentVisibility,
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
} from './card-cache.js';

import { initCustomDatepickers } from './datepicker.js';
import { createTutorialPlayer } from './tutorial-player.js';
import {
  CONDITIONS,
  SEALED_PRESETS,
  STORAGE_KEY,
  makeId,
  parseNumInput,
  parseQtyInput,
  sfIcon,
} from './store/constants.js';
import { formatPrintOptionLabel } from './store/scryfall.js';
import { $, createStoreDomRefs } from './store/dom.js';
import { createThemeController } from './store/theme.js';
import { createInsightsController } from './store/insights.js';
import { createIamPanelController } from './store/iam-panel.js';
import { createHistoryController } from './store/history.js';
import { createTournamentManagerController } from './store/tournament-manager.js';
import { createStoreProfileController } from './store/store-profile.js';
import { createExampleListsController } from './store/examples.js';
import { createStaplesController } from './store/staples.js';
import { createCardPickerController } from './store/card-picker.js';
import { createSummaryAndVsimController } from './store/summary-and-vsim.js';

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
let searchTimer = null;
let activeAddTab = 'card';
let activeVsKind = 'voucher';
let activeView = 'landing';
let firebaseAuthEnabled = false;
let accountStoreState = { storeActivated: false, store: null, organization: null };
const SESSION_HINT_KEY = 'topcut:had-session';
const LAST_VIEW_KEY = 'topcut:last-view';
const STORE_HINT_KEY = 'topcut:had-store';
const VALID_RESTORABLE_VIEWS = new Set([
  'designer',
  'manager',
  'history',
  'drafts',
  'insights',
  'store-profile',
  'leagues-beta',
  'stock-beta',
  'zone-beta',
  'tutorial',
]);

function finishAuthBoot() {
  delete document.documentElement.dataset.authBoot;
}

function readSessionHint() {
  try {
    return localStorage.getItem(SESSION_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

function setSessionHint(active) {
  try {
    if (active) localStorage.setItem(SESSION_HINT_KEY, '1');
    else localStorage.removeItem(SESSION_HINT_KEY);
  } catch {
    // ignore storage errors
  }
}

function readStoreHint() {
  try {
    return localStorage.getItem(STORE_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

function setStoreHint(active) {
  try {
    if (active) localStorage.setItem(STORE_HINT_KEY, '1');
    else localStorage.removeItem(STORE_HINT_KEY);
  } catch {
    // ignore storage errors
  }
}

function readLastView() {
  try {
    const v = localStorage.getItem(LAST_VIEW_KEY) || '';
    return VALID_RESTORABLE_VIEWS.has(v) ? v : '';
  } catch {
    return '';
  }
}

function saveLastView(view) {
  try {
    if (VALID_RESTORABLE_VIEWS.has(view)) {
      localStorage.setItem(LAST_VIEW_KEY, view);
    }
  } catch {
    // ignore storage errors
  }
}

function clearLastView() {
  try {
    localStorage.removeItem(LAST_VIEW_KEY);
  } catch {
    // ignore storage errors
  }
}

let creditAutoApplied = false;
let lastCreditEq = null;
let vsimCollapsed = false;
let tiersSectionCollapsed = false;
let collapsedTierPanels = new Set();
let editingTournament = null;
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

const { els, authEls, iamEls, btnThemeToggle, themeToggleLabel } = createStoreDomRefs();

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

const printOptionLabel = (card) => formatPrintOptionLabel(card, state.currency);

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

function canUseStoreVouchers() {
  return !isUserAuthenticated() || Boolean(accountStoreState.storeActivated);
}

function syncVoucherPrizeUI() {
  const allowVouchers = canUseStoreVouchers();
  const voucherTabBtn = document.querySelector('[data-add-tab="voucher"]');
  if (voucherTabBtn) {
    voucherTabBtn.textContent = allowVouchers ? 'Vales y sellado' : 'Sellado y otros';
  }
  const voucherKindBtn = document.querySelector('[data-vs-kind="voucher"]');
  voucherKindBtn?.classList.toggle('hidden', !allowVouchers);
  if (!allowVouchers && activeVsKind === 'voucher') {
    activeVsKind = 'sealed';
  }
  document.querySelectorAll('[data-vs-kind]').forEach((b) => {
    b.classList.toggle('active', b.dataset.vsKind === activeVsKind);
  });
  els.vsPanelVoucher?.classList.toggle('hidden', !allowVouchers || activeVsKind !== 'voucher');
  els.vsPanelSealed?.classList.toggle('hidden', activeVsKind !== 'sealed');
  els.vsPanelCustom?.classList.toggle('hidden', activeVsKind !== 'custom');
  els.voucherSimCard?.classList.toggle('hidden', !allowVouchers);
}

function syncCreditAutoPrizes() {
  const authed = isUserAuthenticated();
  if (authed && !accountStoreState.storeActivated) {
    creditAutoApplied = false;
    state.prizes = state.prizes.filter((p) => !p.fromSimulator);
    lastCreditEq = null;
    return null;
  }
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

  syncCreditAutoPrizes();
  syncVoucherPrizeUI();

  const authedOnlyViews = new Set(['store-profile', 'manager', 'history', 'drafts', 'insights', 'leagues-beta', 'stock-beta', 'zone-beta']);
  if (!authed && authedOnlyViews.has(activeView)) {
    switchView('landing');
  } else {
    syncStoreAccessUI();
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
  if (!meta.hasReservedList) {
    exampleListsCtrl.setExampleIncludeRl(false);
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

const { renderSummary, renderProfitAdvice, renderVoucherSimulator } = createSummaryAndVsimController({
  els,
  getState: () => state,
  isUserAuthenticated,
  canUseStoreVouchers,
  getVsimCollapsed: () => vsimCollapsed,
  getTiersSectionCollapsed: () => tiersSectionCollapsed,
  getCreditAutoApplied: () => creditAutoApplied,
  getVsimCustomShares: () => vsimCustomShares,
  computeCreditEquilibrium,
  setLastProfitAdvice: (adv) => {
    lastProfitAdvice = adv;
  },
  setLastVoucherSim: (v) => {
    lastVoucherSim = v;
  },
  render: () => render(),
});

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

function applySlopeToState(entryFee, revenueAtPlayers, cost) {
  if (state.profitMode === 'fixed') {
    state.targetProfit = Math.max(0, Math.round(revenueAtPlayers - cost));
  } else if (state.profitMode === 'percent') {
    if (cost > 0) state.targetProfitPct = Math.max(0, Math.round((revenueAtPlayers / cost - 1) * 100));
  } else if (state.profitMode === 'entry') {
    state.fixedEntryFee = Math.max(0, Math.round(entryFee * 2) / 2);
  }
}

// --- Scryfall Search, Card Picker & Staples ---

const cardPickerCtrl = createCardPickerController({
  els,
  getState: () => state,
  getCalcInput,
  getActiveTierTarget: () => activeTierTarget,
});
const {
  hideDropdown,
  updateActiveOption,
  runCardSearch,
  updatePreviewMarketInfo,
  renderSavedCards,
  selectCard,
  updateVersionDialogPreview,
  openVersionDialog,
} = cardPickerCtrl;

const staplesCtrl = createStaplesController({
  els,
  API_BASE,
  getState: () => state,
  getActiveAddTab: () => activeAddTab,
  getActiveTierTarget: () => activeTierTarget,
  buildStaplesQuery,
  openImageDialog,
  openVersionDialog,
});
const {
  liveMetaStaplesByFormat,
  ensureMetaStaplesLoaded,
  loadStaples,
  scheduleStaplesLoad,
} = staplesCtrl;

// --- Format Example Prize Lists (100% / 85% / 75%, +20% old/RL) ---

const exampleListsCtrl = createExampleListsController({
  els,
  getState: () => state,
  getCalcInput,
  getActiveTierTarget: () => activeTierTarget,
  isUserAuthenticated,
  liveMetaStaplesByFormat,
  ensureMetaStaplesLoaded,
  setExampleDestLabel,
  tierDestLabel,
  openImageDialog,
  openVersionDialog,
  pushCardPrize,
  onClearCreditAuto: () => {
    creditAutoApplied = false;
  },
  render,
  showToast,
});

const { ensureExamplePoolsLoaded, renderExampleStapleLists } = exampleListsCtrl;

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
  if (cardPickerCtrl.getSelectedCard()) updatePreviewMarketInfo();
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
    exampleListsCtrl.setExampleIncludeRl(false);
    if (els.staplesRlFilter) els.staplesRlFilter.value = 'all';
  }
  state.stapleMin = nextMeta.minStaplePrice;
  if (els.staplesMin) els.staplesMin.value = String(state.stapleMin);
  exampleListsCtrl.resetFormatPools();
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
    exampleListsCtrl.resetPoolsLoaded();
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
  exampleListsCtrl.resetAll();
  cardPickerCtrl.clearSelectedCard();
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
    exampleListsCtrl.setExampleBudgetPct(Number(btn.dataset.examplePct) || 85);
    renderExampleStapleLists(calcTournament(getCalcInput()));
  });
});

els.toggleExampleRl.addEventListener('change', () => {
  exampleListsCtrl.setExampleIncludeRl(!!els.toggleExampleRl.checked);
  renderExampleStapleLists(calcTournament(getCalcInput()));
});

els.btnRerollExamples.addEventListener('click', () => {
  exampleListsCtrl.bumpExampleVariantSeed();
  renderExampleStapleLists(calcTournament(getCalcInput()));
});

els.verSelect.addEventListener('change', () => {
  const ctx = cardPickerCtrl.getVersionModalCtx();
  const chosen = cardPickerCtrl.getVersionModalPrints().find((p) => p.id === els.verSelect.value);
  if (chosen && ctx) {
    ctx.card = chosen;
    updateVersionDialogPreview();
  }
});
els.verFinish.addEventListener('change', updateVersionDialogPreview);
els.verDialogClose.addEventListener('click', () => els.versionDialog.close());
els.versionDialog.addEventListener('click', (e) => {
  if (e.target === els.versionDialog) els.versionDialog.close();
});
els.btnConfirmVersion.addEventListener('click', () => {
  const ctx = cardPickerCtrl.getVersionModalCtx();
  if (!ctx?.card) return;
  const chosen = ctx.card;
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

  if (ctx.mode === 'edit-prize' && ctx.prizeId) {
    updatePrize(ctx.prizeId, {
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
  } else if (ctx.mode === 'edit-example') {
    exampleListsCtrl.setExampleCardOverride(chosen.name, chosen);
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
  const results = cardPickerCtrl.getSearchResults();
  const idx = cardPickerCtrl.getActiveResultIdx();
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    updateActiveOption(idx + 1);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    updateActiveOption(idx - 1);
  } else if (e.key === 'Enter' && idx >= 0 && results[idx]) {
    e.preventDefault();
    selectCard(results[idx]);
  } else if (e.key === 'Escape') {
    hideDropdown();
  }
});

els.cardSearch.addEventListener('blur', () => {
  setTimeout(hideDropdown, 150);
});

els.previewFinish.addEventListener('change', updatePreviewMarketInfo);

els.previewVersion.addEventListener('change', () => {
  const chosen = cardPickerCtrl.getCurrentCardPrints().find((p) => p.id === els.previewVersion.value);
  if (chosen) selectCard(chosen, { keepPrints: true });
});

els.btnClearCard.addEventListener('click', () => {
  cardPickerCtrl.clearSelectedCard();
  els.selectedCardBox.classList.add('hidden');
  els.cardSearch.value = '';
  els.cardSearch.focus();
});

els.btnAddCard.addEventListener('click', () => {
  const currentCard = cardPickerCtrl.getSelectedCard();
  if (!currentCard) return;
  const finish = els.previewFinish.value;
  const condition = els.previewCondition.value || 'NM';
  const market = getMarketPrice(currentCard.prices, state.currency, finish);
  const parsedPrice = parseNumInput(els.previewPrice);
  const manualPrice =
    parsedPrice !== null &&
    (market.price === null || Math.abs(parsedPrice - market.price) > 0.005)
      ? parsedPrice
      : null;

  pushCardPrize(currentCard, {
    finish,
    condition,
    place: els.previewPlace.value.trim() || '1º',
    qty: parseQtyInput(els.previewQty),
    minPlayers: activeTierTarget,
    manualPrice,
  });

  cardPickerCtrl.clearSelectedCard();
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
  if (!canUseStoreVouchers()) return;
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

function syncEditBanner() {
  const isEditing = Boolean(editingTournament && editingTournament.id);
  els.designerEditBanner?.classList.toggle('hidden', !isEditing);
  if (isEditing && els.designerEditLabel) {
    els.designerEditLabel.textContent = `${editingTournament.name || 'Torneo'} · ${editingTournament.playedAt || ''}`;
  }
  if (els.btnOpenSave) {
    els.btnOpenSave.classList.toggle('hidden', !isUserAuthenticated() || isEditing);
  }
}

function loadTournamentIntoDesigner(item, { asEdit = false } = {}) {
  if (!item || typeof item !== 'object') return;
  const cfg = item.config && typeof item.config === 'object' ? item.config : {};
  const nextFormat = String(item.format || cfg.format || 'commander').toLowerCase();
  const safeMeta = getFormatMeta(nextFormat);
  state = {
    ...defaultState(),
    ...cfg,
    format: safeMeta.id,
    eventType: String(item.eventType || safeMeta.defaultEventType || 'weekly'),
    players: Number(cfg.players || item.plannedPlayers || item.capacity || 16) || 16,
    profitMode: migrateProfitMode(cfg.profitMode),
    fixedEntryFee: Number(cfg.fixedEntryFee ?? item.entryFee ?? 15) || 0,
    limitedUnitsPerPlayer:
      cfg.limitedUnitsPerPlayer ?? safeMeta.limitedDefaults?.unitsPerPlayer ?? 3,
    limitedUnitCost:
      cfg.limitedUnitCost ?? safeMeta.limitedDefaults?.unitCost ?? 3.4,
    limitedExtraPerPlayer: cfg.limitedExtraPerPlayer ?? 0,
    prizes: Array.isArray(cfg.prizes)
      ? cfg.prizes.map((p) => ({ ...p, id: p.id || makeId() }))
      : [],
  };
  simulatedPlayers = null;
  if (state.profitMode === 'fixed-prizes') {
    creditAutoApplied = false;
    state.prizes = state.prizes.filter((p) => !p.fromSimulator);
  }
  editingTournament = asEdit
    ? { id: item.id, name: item.name, playedAt: item.playedAt, status: item.status }
    : null;
  exampleListsCtrl.resetPoolsLoaded();
  render();
  if (isUserAuthenticated()) ensureExamplePoolsLoaded();
  syncEditBanner();
  switchView('designer');
}

function syncRailAccountSubtitle() {
  if (!authEls.railUserSub) return;
  const user = getCurrentUser();
  if (!user) {
    authEls.railUserSub.textContent = 'Cuenta Google';
    return;
  }
  authEls.railUserSub.textContent = accountStoreState.storeActivated
    ? 'Tienda · Plan Pro'
    : 'Organizador';
}

let unverifiedBannerDismissed = false;

function syncUnverifiedBanner() {
  const authed = isUserAuthenticated();
  const isStore = Boolean(authed && accountStoreState.storeActivated && accountStoreState.store);
  const storeDoc = accountStoreState.store;
  const level = storeDoc?.verificationLevel || 'unverified';
  const isUnverified = isStore && level === 'unverified';

  if (els.storeProgressPill && isStore) {
    const tier =
      level === 'payouts_enabled' ? 3 : level === 'business_verified' ? 2 : level === 'owner_verified' ? 1 : 0;
    els.storeProgressPill.textContent = tier >= 1 ? `Nivel ${tier} ✓` : 'Sin verif.';
    els.storeProgressPill.className = `count-pill ${tier >= 1 ? 'is-verified' : 'is-unverified'}`;
  }

  const showBanner = Boolean(isUnverified && !unverifiedBannerDismissed);
  els.unverifiedStoreBanner?.classList.toggle('hidden', !showBanner);
  if (showBanner && els.unverifiedBannerText) {
    const st = storeDoc?.verificationStatus || 'none';
    if (st === 'pending_review') {
      els.unverifiedBannerText.textContent =
        'Tu cuenta de tienda aún no está verificada (solicitud de Nivel 1 pendiente de revisión).';
    } else if (st === 'rejected') {
      els.unverifiedBannerText.textContent =
        'Tu cuenta de tienda no ha sido verificada (solicitud rechazada). Revisa el motivo y vuelve a intentarlo.';
    } else {
      els.unverifiedBannerText.textContent =
        'Tu cuenta de tienda todavía no está verificada. Verifica tu titularidad (Nivel 1) por teléfono, dominio o DM cuando quieras.';
    }
  }
}

function syncStoreAccessUI() {
  const authed = isUserAuthenticated();
  const isStore = Boolean(authed && accountStoreState.storeActivated);
  document.querySelectorAll('[data-store-only="true"]').forEach((el) => {
    el.classList.toggle('hidden', !isStore);
  });
  els.railStoreCta?.classList.toggle('hidden', !authed || isStore);
  els.accountStoreCta?.classList.toggle('hidden', !authed || isStore);
  els.accountStoreActiveBox?.classList.toggle('hidden', !isStore);
  if (isStore && accountStoreState.store && els.accountStoreLabel) {
    els.accountStoreLabel.textContent = ` · ${accountStoreState.store.name || ''}`;
  }
  syncUnverifiedBanner();
  syncRailAccountSubtitle();
  syncVoucherPrizeUI();
}

async function refreshAccountStoreState() {
  if (!isUserAuthenticated()) {
    accountStoreState = { storeActivated: false, store: null, organization: null };
    syncStoreAccessUI();
    return;
  }
  const { organization, store } = await fetchAccountOrganizationFull();
  accountStoreState = {
    storeActivated: Boolean(organization?.storeActivated && store),
    store: store || null,
    organization: organization || null,
  };
  setStoreHint(accountStoreState.storeActivated);
  syncStoreAccessUI();
  if (activeView === 'designer') {
    render();
  }
  if (activeView === 'store-profile' && store) {
    storeProfileCtrl.renderStoreView(store, store.latestVerificationRequest || null);
  }
}

let selectedActivateMethod = 'level0';

function showActivateStep(step) {
  const isChoose = step !== 'form';
  els.actStepChoose?.classList.toggle('hidden', !isChoose);
  els.actStepForm?.classList.toggle('hidden', isChoose);
}

function selectActivateMethod(method) {
  selectedActivateMethod = ['level0', 'google_phone', 'domain_email', 'social_dm'].includes(method)
    ? method
    : 'level0';
  const isLevel0 = selectedActivateMethod === 'level0';
  els.actL1Tabs?.classList.toggle('hidden', isLevel0);
  els.actModeSwitchHint?.classList.toggle('hidden', !isLevel0);
  document.querySelectorAll('[data-act-method]').forEach((btn) => {
    const isAct = btn.dataset.actMethod === selectedActivateMethod;
    btn.classList.toggle('active', isAct);
    btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
  });
  const isPhone = selectedActivateMethod === 'google_phone';
  const isDomain = selectedActivateMethod === 'domain_email';
  const isSocial = selectedActivateMethod === 'social_dm';
  els.actExtraPhone?.classList.toggle('hidden', !isPhone);
  els.actExtraDomain?.classList.toggle('hidden', !isDomain);
  els.actExtraSocial?.classList.toggle('hidden', !isSocial);
  if (els.actPhoneInput) els.actPhoneInput.required = isPhone;
  if (els.actDomainWebsite) els.actDomainWebsite.required = isDomain;
  if (els.actDomainEmail) els.actDomainEmail.required = isDomain;
  if (els.btnConfirmActivateStore) {
    els.btnConfirmActivateStore.textContent =
      selectedActivateMethod === 'level0'
        ? 'Activar tienda (Plan Pro Beta gratis)'
        : 'Activar tienda e iniciar verificación';
  }
}

function openActivateStoreDialog() {
  if (els.actStoreError) {
    els.actStoreError.textContent = '';
    els.actStoreError.classList.add('hidden');
  }
  if (els.actStoreCountry && !els.actStoreCountry.value.trim()) {
    els.actStoreCountry.value = 'España';
  }
  selectActivateMethod('level0');
  showActivateStep('choose');
  if (typeof els.activateStoreDialog?.showModal === 'function') {
    els.activateStoreDialog.showModal();
  }
}

const HERO_VIEW_META = {
  landing: {
    eyebrow: 'TopCut',
    title: 'Inicio',
    sub: 'Planifica torneos rentables y claros en minutos',
  },
  designer: {
    eyebrow: 'Gestor de Torneos',
    title: 'Creador de torneos',
    sub: 'Configura entrada, premios y punto de equilibrio en tiempo real',
  },
  manager: {
    eyebrow: 'Gestor de Torneos',
    title: 'Torneos activos',
    sub: 'Controla inscritos, recaudación estimada, QR y edición rápida',
  },
  history: {
    eyebrow: 'Gestor de Torneos',
    title: 'Historial',
    sub: 'Consulta torneos pasados y los premios entregados',
  },
  drafts: {
    eyebrow: 'Gestor de Torneos',
    title: 'Borradores',
    sub: 'Torneos guardados pendientes de publicar',
  },
  insights: {
    eyebrow: 'Gestor de Torneos',
    title: 'Analítica',
    sub: 'Rendimiento, asistencia y evolución de tus eventos',
  },
  'store-profile': {
    eyebrow: 'Tienda',
    title: 'Perfil de tienda',
    sub: 'Datos comerciales, progreso y verificación de titularidad',
  },
  'leagues-beta': {
    eyebrow: 'Módulo futuro',
    title: 'Ligas',
    sub: 'Clasificaciones por temporada y finales (Beta)',
  },
  'stock-beta': {
    eyebrow: 'Módulo futuro',
    title: 'Inventario',
    sub: 'Stock y rotación de premios de tu tienda (Beta)',
  },
  'zone-beta': {
    eyebrow: 'Módulo futuro',
    title: 'Torneos en tu zona',
    sub: 'Coordinación y visibilidad con tu comunidad local (Beta)',
  },
  tutorial: {
    eyebrow: 'Ayuda',
    title: 'Tutorial',
    sub: 'Recorrido interactivo paso a paso',
  },
};

function syncSectionHero(view) {
  const meta = HERO_VIEW_META[view] || HERO_VIEW_META.landing;
  if (els.heroSectionEyebrow) els.heroSectionEyebrow.textContent = meta.eyebrow;
  if (els.heroSectionTitle) els.heroSectionTitle.textContent = meta.title;
  if (els.heroSectionSub) els.heroSectionSub.textContent = meta.sub;
}

function setSettingsMenuOpen(open) {
  const isOpen = Boolean(open);
  els.railSettingsPopover?.classList.toggle('hidden', !isOpen);
  els.btnRailSettings?.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
}

function switchView(view) {
  const authed = isUserAuthenticated();
  const authedOnlyViews = new Set(['store-profile', 'manager', 'history', 'drafts', 'insights', 'leagues-beta', 'stock-beta', 'zone-beta']);
  const storeOnlyViews = new Set(['store-profile', 'leagues-beta', 'stock-beta', 'zone-beta']);
  if (!authed && authedOnlyViews.has(view)) {
    view = 'landing';
  }
  if (authed && view === 'landing') {
    view = 'designer';
  }
  if (authed && storeOnlyViews.has(view) && !accountStoreState.storeActivated) {
    showToast('Activa tu perfil de tienda para desbloquear esta sección.');
    openActivateStoreDialog();
    view = 'designer';
  }

  activeView = view;
  if (authed && view !== 'landing') {
    saveLastView(view);
  }
  syncSectionHero(view);
  setSettingsMenuOpen(false);
  const isTournamentModule = ['designer', 'manager', 'history', 'drafts', 'insights'].includes(view);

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
    manager: els.viewManager,
    history: els.viewHistory,
    drafts: els.viewDrafts,
    insights: els.viewInsights,
    'store-profile': els.viewStoreProfile,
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

  if (view === 'designer') {
    syncEditBanner();
    render();
  }
  if (view === 'store-profile') {
    storeProfileCtrl.refreshStoreProfile();
  }
  if (view === 'manager') {
    managerCtrl.refreshManagerView();
    managerCtrl.startPolling();
  } else {
    managerCtrl.stopPolling();
  }
  if (view === 'history') refreshHistoryView();
  if (view === 'drafts') refreshDraftsView();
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
  const items = res.items || [];
  const activeCount = items.filter((t) => t.status === 'published' || t.status === 'in_progress').length;
  const historyCount = items.filter((t) => t.status !== 'draft').length;
  const draftsCount = items.filter((t) => t.status === 'draft').length;
  els.historyCount.textContent = String(historyCount);
  if (els.activeTournamentsCount) els.activeTournamentsCount.textContent = String(activeCount);
  if (els.draftsCount) els.draftsCount.textContent = String(draftsCount);
}

els.btnSaveEditTournament?.addEventListener('click', async () => {
  if (!editingTournament?.id) return;
  const targetId = editingTournament.id;
  const btn = els.btnSaveEditTournament;
  btn.disabled = true;
  btn.textContent = 'Guardando…';
  try {
    const effectivePlayers = simulatedPlayers !== null ? simulatedPlayers : state.players;
    const res = await updateTournament(targetId, {
      format: getFormatMeta(state.format).id,
      eventType: state.eventType || 'weekly',
      plannedPlayers: state.players,
      actualPlayers: effectivePlayers,
      config: {
        ...state,
        format: getFormatMeta(state.format).id,
        players: effectivePlayers,
      },
    });
    if (!res.ok) {
      showToast(res.error || 'No se pudieron guardar los cambios.');
      return;
    }
    editingTournament = null;
    syncEditBanner();
    showToast('Cambios guardados en el torneo.');
    await refreshHistoryCount();
    managerCtrl.setActiveTournamentId(res.item?.id || targetId);
    switchView('manager');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Guardar cambios';
  }
});

els.btnCancelEditTournament?.addEventListener('click', () => {
  const prevId = editingTournament?.id || '';
  editingTournament = null;
  syncEditBanner();
  if (prevId) managerCtrl.setActiveTournamentId(prevId);
  switchView('manager');
  showToast('Edición cancelada.');
});

// --- Store Profile & Level 1 Verification ---
const storeProfileCtrl = createStoreProfileController({
  els,
  fetchStoreVerification,
  updateStoreProfile,
  requestGooglePhoneVerification,
  confirmGooglePhoneVerification,
  requestDomainEmailVerification,
  confirmDomainEmailVerification,
  startSocialDmVerification,
  submitSocialDmVerification,
  onStoreUpdated: (updatedStore) => {
    accountStoreState.storeActivated = true;
    accountStoreState.store = updatedStore;
    syncStoreAccessUI();
  },
  showToast,
});

els.btnBannerVerifyStore?.addEventListener('click', () => {
  switchView('store-profile');
  document.getElementById('sp-verify-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});
els.btnBannerDismiss?.addEventListener('click', () => {
  unverifiedBannerDismissed = true;
  els.unverifiedStoreBanner?.classList.add('hidden');
});

els.btnRailActivateStore?.addEventListener('click', openActivateStoreDialog);
els.btnAccountActivateStore?.addEventListener('click', () => {
  authEls.dialog?.close();
  openActivateStoreDialog();
});
els.btnAccountOpenStore?.addEventListener('click', () => {
  authEls.dialog?.close();
  switchView('store-profile');
});
els.activateStoreClose?.addEventListener('click', () => els.activateStoreDialog?.close());
els.activateStoreDialog?.addEventListener('click', (e) => {
  if (e.target === els.activateStoreDialog) els.activateStoreDialog.close();
});
document.querySelectorAll('[data-act-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.actMode === 'verified' ? 'google_phone' : 'level0';
    selectActivateMethod(mode);
    showActivateStep('form');
  });
});
els.btnActSwitchVerified?.addEventListener('click', () => {
  selectActivateMethod('google_phone');
});
document.querySelectorAll('[data-act-method]').forEach((btn) => {
  btn.addEventListener('click', () => selectActivateMethod(btn.dataset.actMethod));
});
els.btnActBack?.addEventListener('click', () => showActivateStep('choose'));
els.activateStoreForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (els.actStoreError) {
    els.actStoreError.textContent = '';
    els.actStoreError.classList.add('hidden');
  }
  const payload = {
    name: els.actStoreName?.value.trim() || '',
    address: {
      street: els.actStoreStreet?.value.trim() || '',
      postalCode: els.actStorePostal?.value.trim() || '',
      city: els.actStoreCity?.value.trim() || '',
      province: els.actStoreProvince?.value.trim() || '',
      country: els.actStoreCountry?.value.trim() || '',
    },
  };
  const btn = els.btnConfirmActivateStore;
  const method = selectedActivateMethod;
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Activando…';
  }
  try {
    const res = await activateStoreProfile(payload);
    if (!res.ok) {
      if (els.actStoreError) {
        els.actStoreError.textContent = res.error;
        els.actStoreError.classList.remove('hidden');
      }
      return;
    }
    accountStoreState = {
      storeActivated: true,
      store: res.store,
      organization: res.organization,
    };
    setStoreHint(true);
    syncStoreAccessUI();

    let toastMsg = 'Perfil de tienda activado con Plan Pro (beta gratuita).';
    if (method === 'google_phone') {
      const vRes = await requestGooglePhoneVerification({
        phone: els.actPhoneInput?.value.trim() || '',
        googleMapsUrl: els.actMapsUrl?.value.trim() || '',
      });
      toastMsg = vRes.ok
        ? 'Tienda activada y solicitud por teléfono iniciada.'
        : `Tienda activada. No se pudo iniciar verificación: ${vRes.error}`;
    } else if (method === 'domain_email') {
      const vRes = await requestDomainEmailVerification({
        websiteUrl: els.actDomainWebsite?.value.trim() || '',
        email: els.actDomainEmail?.value.trim() || '',
      });
      toastMsg = vRes.ok
        ? 'Tienda activada y código de dominio generado.'
        : `Tienda activada. Revisa el correo de dominio: ${vRes.error}`;
    } else if (method === 'social_dm') {
      const vRes = await startSocialDmVerification({
        platform: els.actSocialPlatform?.value || 'instagram',
        handle: els.actSocialHandle?.value.trim() || '',
      });
      toastMsg = vRes.ok
        ? 'Tienda activada. Tu código temporal para DM ya está listo.'
        : `Tienda activada. No se pudo generar el código: ${vRes.error}`;
    }

    els.activateStoreDialog?.close();
    showToast(toastMsg);
    if (method !== 'level0') {
      storeProfileCtrl.setVerifyTab(method);
    }
    switchView('store-profile');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent =
        selectedActivateMethod === 'level0'
          ? 'Activar tienda (Plan Pro Beta gratis)'
          : 'Activar tienda e iniciar verificación';
    }
  }
});

// --- Active Tournaments Manager View (List, KPIs, Quick Edit, QR, Code, Rules & Registrations) ---
const managerCtrl = createTournamentManagerController({
  els,
  listHistory,
  fetchTournamentById,
  fetchTournamentQr,
  regenerateTournamentQr,
  fetchTournamentRegistrations,
  addTournamentRegistration,
  updateTournamentRegistration,
  removeTournamentRegistration,
  fetchStorePlayers,
  fetchOrganizationProfile,
  updateTournament,
  updateTournamentStatus,
  updateTournamentRules,
  updateTournamentVisibility,
  getActiveWorkspaceUid,
  isStoreActivated: () => Boolean(accountStoreState.storeActivated),
  onEditTournamentInCreator: (item) => loadTournamentIntoDesigner(item, { asEdit: true }),
  onOpenOrgProfile: () => openAuthDialog(false),
  refreshHistoryCount,
  showToast,
});

// --- Save Tournament Dialog & History View ---

const { refreshHistoryView, refreshDraftsView, clearHistoryCache } = createHistoryController({
  els,
  getState: () => state,
  getCalcInput,
  getSimulatedPlayers: () => simulatedPlayers,
  getActiveView: () => activeView,
  listHistory,
  saveTournament,
  fetchTournamentRegistrations,
  updateTournament,
  updateTournamentStatus,
  exportHistoryJson,
  showToast,
  refreshHistoryCount,
  refreshInsightsView: () => refreshInsightsView(),
  onManageTournament: (tournamentId) => {
    managerCtrl.setActiveTournamentId(tournamentId);
    switchView('manager');
  },
  onLoadTemplate: (item) => {
    if (item.config && typeof item.config === 'object') {
      loadTournamentIntoDesigner(item, { asEdit: false });
      showToast(`Plantilla "${item.name}" cargada`);
    }
  },
  onDeleteHistoryItem: async (itemId) => {
    const res = await deleteHistoryItem(itemId);
    if (!res || !res.ok) {
      showToast(res?.error || 'No se pudo eliminar el torneo.');
      return;
    }
    showToast('Torneo eliminado');
    await refreshHistoryCount();
    if (activeView === 'drafts') refreshDraftsView();
    else refreshHistoryView();
  },
});

// --- Insights View ---

const { refreshInsightsView } = createInsightsController({
  els,
  getCurrency: () => state.currency,
  fetchInsightsData,
});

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

// --- Firebase Auth Dialog & Account IAM ---
const { showIamStatus, refreshIamPanel } = createIamPanelController({
  iamEls,
  getCurrentUser,
  fetchWorkspaces,
  fetchAccountMembers,
  fetchOrganizationProfile,
  updateOrganizationProfile,
  checkOrganizationSlug,
  getActiveWorkspaceUid,
  setActiveWorkspaceUid,
  updateAccountMemberRole,
  removeAccountMember,
  onWorkspaceRevoked: () => {
    clearHistoryCache();
    refreshHistoryCount();
    if (activeView === 'history') refreshHistoryView();
    if (activeView === 'insights') refreshInsightsView();
    if (activeView === 'manager') managerCtrl.refreshManagerView();
  },
});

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
    const photoUrl = typeof user.photoURL === 'string' ? user.photoURL.trim() : '';
    authEls.openBtn.title = `Sesión iniciada: ${user.email || label}`;
    if (authEls.railUserName) authEls.railUserName.textContent = label;
    els.btnSettingsProfile?.classList.remove('hidden');
    els.btnSettingsLogout?.classList.remove('hidden');
    if (authEls.railUserPhoto && authEls.railUserIcon) {
      if (photoUrl) {
        authEls.railUserPhoto.src = photoUrl;
        authEls.railUserPhoto.classList.remove('hidden');
        authEls.railUserIcon.classList.add('hidden');
      } else {
        authEls.railUserPhoto.removeAttribute('src');
        authEls.railUserPhoto.classList.add('hidden');
        authEls.railUserIcon.classList.remove('hidden');
      }
    }
    if (authEls.userLabel) authEls.userLabel.textContent = user.email || label;
    if (authEls.title) authEls.title.textContent = 'Tu cuenta';
    authEls.signedInPanel?.classList.remove('hidden');
    authEls.signedOutPanel?.classList.add('hidden');
  } else {
    authEls.openBtn.title = 'Inicia sesión con Google para guardar tus torneos';
    if (authEls.railUserName) authEls.railUserName.textContent = 'Iniciar sesión';
    els.btnSettingsProfile?.classList.add('hidden');
    els.btnSettingsLogout?.classList.add('hidden');
    if (authEls.railUserPhoto && authEls.railUserIcon) {
      authEls.railUserPhoto.removeAttribute('src');
      authEls.railUserPhoto.classList.add('hidden');
      authEls.railUserIcon.classList.remove('hidden');
    }
    if (authEls.title) authEls.title.textContent = authRegisterMode ? 'Crear cuenta' : 'Iniciar sesión';
    authEls.signedInPanel?.classList.add('hidden');
    authEls.signedOutPanel?.classList.remove('hidden');
  }
  syncRailAccountSubtitle();
}

authEls.railUserPhoto?.addEventListener('error', () => {
  authEls.railUserPhoto.classList.add('hidden');
  authEls.railUserIcon?.classList.remove('hidden');
});

els.btnRailSettings?.addEventListener('click', (e) => {
  e.stopPropagation();
  const isClosed = els.railSettingsPopover?.classList.contains('hidden');
  setSettingsMenuOpen(isClosed);
});

els.btnSettingsProfile?.addEventListener('click', () => {
  setSettingsMenuOpen(false);
  openAuthDialog(false);
});

els.btnSettingsLogout?.addEventListener('click', async () => {
  setSettingsMenuOpen(false);
  setActiveWorkspaceUid('');
  setSessionHint(false);
  setStoreHint(false);
  clearLastView();
  await signOutUser();
  showToast('Sesión cerrada.');
});

document.addEventListener('click', (e) => {
  if (!els.railSettingsPopover || els.railSettingsPopover.classList.contains('hidden')) return;
  if (
    els.railSettingsPopover.contains(e.target) ||
    els.btnRailSettings?.contains(e.target)
  ) {
    return;
  }
  setSettingsMenuOpen(false);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !els.railSettingsPopover?.classList.contains('hidden')) {
    setSettingsMenuOpen(false);
  }
});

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

let tutorialPlayer = null;
const { loadLocalTheme, loadUserTheme } = createThemeController({
  btnThemeToggle,
  themeToggleLabel,
  getCurrentUser,
  fetchProfile,
  saveProfile,
});

async function setupCloudAuth() {
  const cachedConfig = getCachedPublicConfig();
  const freshConfigPromise = fetchPublicConfig();
  const config = cachedConfig?.firebase ? cachedConfig : await freshConfigPromise;
  if (!config || !config.firebase) {
    firebaseAuthEnabled = false;
    authEls.openBtn?.classList.add('hidden');
    setSessionHint(false);
    finishAuthBoot();
    applyAuthModeUI();
    await refreshHealthStatus();
    await refreshHistoryCount();
    return;
  }

  firebaseAuthEnabled = true;
  authEls.emailSection?.classList.toggle('hidden', config.allowEmailPasswordAuth !== true);
  authEls.openBtn?.classList.remove('hidden');
  setAuthTokenProvider(getIdToken);

  freshConfigPromise.then((fresh) => {
    if (!fresh) return;
    authEls.emailSection?.classList.toggle('hidden', fresh.allowEmailPasswordAuth !== true);
  });

  let prevUid = null;
  onAuthUserChanged((user) => {
    finishAuthBoot();
    const nextUid = user ? user.uid : null;
    updateAuthUI(user);

    if (prevUid && !nextUid) {
      // Signed out: wipe any cached user records from memory & local storage
      setActiveWorkspaceUid('');
      setSessionHint(false);
      setStoreHint(false);
      clearLastView();
      unverifiedBannerDismissed = false;
      accountStoreState = { storeActivated: false, store: null, organization: null };
      clearLocalSessionCache();
      clearHistoryCache();
      els.historyCount.textContent = '0';
      if (els.activeTournamentsCount) els.activeTournamentsCount.textContent = '0';
      editingTournament = null;
      syncEditBanner();
      state = { ...defaultState(), profitMode: 'fixed' };
      creditAutoApplied = false;
      lastCreditEq = null;
      activeView = 'landing';
      loadLocalTheme();
    } else if (!nextUid) {
      setSessionHint(false);
      setStoreHint(false);
      clearLastView();
    } else if (!prevUid && nextUid) {
      unverifiedBannerDismissed = false;
      setSessionHint(true);
      if (readStoreHint()) {
        accountStoreState.storeActivated = true;
      }
      const savedView = readLastView();
      activeView = savedView || 'designer';
      loadUserTheme();
    }
    prevUid = nextUid;

    applyAuthModeUI();
    refreshHealthStatus();
    if (user) {
      refreshAccountStoreState();
      refreshHistoryCount();
      if (activeView === 'history') refreshHistoryView();
      if (activeView === 'insights') refreshInsightsView();
    } else {
      els.historyCount.textContent = '0';
      if (els.activeTournamentsCount) els.activeTournamentsCount.textContent = '0';
    }
  });

  try {
    await initFirebaseAuth(config.firebase);
  } finally {
    finishAuthBoot();
  }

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
    setSessionHint(false);
    setStoreHint(false);
    clearLastView();
    await signOutUser();
    authEls.dialog?.close();
    showToast('Sesión cerrada.');
  });

  iamEls.workspaceSelect?.addEventListener('change', async () => {
    const nextUid = iamEls.workspaceSelect.value || '';
    setActiveWorkspaceUid(nextUid);
    clearHistoryCache();
    await refreshIamPanel();
    await refreshAccountStoreState();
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
if (!readSessionHint()) {
  applyAuthModeUI();
}
updateVoucherLiveHint();
updateRaffleLiveHint();
renderSavedCards();
setupCloudAuth();
