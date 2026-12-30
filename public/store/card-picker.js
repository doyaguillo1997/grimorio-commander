import {
  calcExampleCardCost,
  calcTournament,
  formatMoney,
  getMarketPrice,
} from '../calc.mjs';
import {
  getCachedObjectUrl,
  listSavedCards,
  removeSavedCard,
  saveCard,
  updateSavedCardMeta,
} from '../card-cache.js';
import {
  fetchPrints,
  fetchScryfallCards,
  formatPrintOptionLabel,
  normalizeScryfallCard,
} from './scryfall.js';

export function createCardPickerController({
  els,
  getState,
  getCalcInput,
  getActiveTierTarget,
}) {
  let searchResults = [];
  let activeResultIdx = -1;
  let selectedCard = null;
  let currentCardPrints = [];
  let searchAbort = null;
  let versionModalCtx = null;
  let versionModalPrints = [];

  const printOptionLabel = (card) => formatPrintOptionLabel(card, getState().currency);

  function hideDropdown() {
    els.cardResults.classList.add('hidden');
    els.cardSearch.setAttribute('aria-expanded', 'false');
    els.cardSearch.removeAttribute('aria-activedescendant');
    activeResultIdx = -1;
  }

  function renderDropdown(cards) {
    const state = getState();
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
    const state = getState();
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
    const state = getState();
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
    populateVersionDialogTiers(options.minPlayers ?? getActiveTierTarget());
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

  return {
    getSearchResults: () => searchResults,
    getActiveResultIdx: () => activeResultIdx,
    getSelectedCard: () => selectedCard,
    clearSelectedCard: () => {
      selectedCard = null;
      currentCardPrints = [];
    },
    getCurrentCardPrints: () => currentCardPrints,
    getVersionModalCtx: () => versionModalCtx,
    getVersionModalPrints: () => versionModalPrints,
    hideDropdown,
    updateActiveOption,
    runCardSearch,
    populateVersionSelect,
    updatePreviewMarketInfo,
    renderSavedCards,
    selectCard,
    updateVersionDialogPreview,
    openVersionDialog,
  };
}
