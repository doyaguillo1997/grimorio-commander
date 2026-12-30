import {
  calcExampleCardCost,
  formatMoney,
  getFormatMeta,
  getMarketPrice,
} from '../calc.mjs';
import {
  buildSaltMap,
  getCardSaltScore,
  getTopSaltyNames,
  sortCardsBySalt,
} from '../salt-scores.mjs';
import {
  META_STAPLES_SNAPSHOT,
  MTGTOP8_FORMATS,
  buildMetaStaplesMap,
  getCardMetaInfo,
  getTopMetaNames,
  sortCardsByMeta,
} from '../meta-staples.mjs';
import { scryfallSearchPage } from './scryfall.js';

const STAPLES_PAGE_SIZE = 24;

export function createStaplesController({
  els,
  API_BASE,
  getState,
  getActiveAddTab,
  getActiveTierTarget,
  buildStaplesQuery,
  openImageDialog,
  openVersionDialog,
}) {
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
    const state = getState();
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
    const state = getState();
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
    const state = getState();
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
          minPlayers: getActiveTierTarget(),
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
    if (getActiveAddTab() !== 'staples') return;
    const state = getState();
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

  return {
    liveMetaStaplesByFormat,
    ensureMetaStaplesLoaded,
    loadStaples,
    scheduleStaplesLoad,
  };
}
