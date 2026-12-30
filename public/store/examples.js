import {
  CEDH_TOP_STAPLE_NAMES,
  buildFormatExampleLists,
  calcTournament,
  formatMoney,
  getFormatMeta,
} from '../calc.mjs';
import { MTGTOP8_FORMATS, getTopMetaNames } from '../meta-staples.mjs';
import { getCachedObjectUrl } from '../card-cache.js';
import {
  OFFLINE_1V1_STAPLES,
  OFFLINE_COMMANDER_STAPLES,
  sfIcon,
} from './constants.js';
import { scryfallSearchPage } from './scryfall.js';

export function createExampleListsController({
  els,
  getState,
  getCalcInput,
  getActiveTierTarget,
  isUserAuthenticated,
  liveMetaStaplesByFormat,
  ensureMetaStaplesLoaded,
  setExampleDestLabel,
  tierDestLabel,
  openImageDialog,
  openVersionDialog,
  pushCardPrize,
  onClearCreditAuto,
  render,
  showToast,
}) {
  let exampleBudgetPct = 85;
  let exampleIncludeRl = false;
  let exampleVariantSeed = 0;
  let exampleNormalPool = [];
  let exampleCedhPool = [];
  let exampleRlPool = [];
  let examplePoolsLoadedFor = '';
  let examplePoolsLoading = false;
  const examplePoolsCache = new Map();
  const exampleCardOverrides = new Map();

  function getExamplePoolCards() {
    const state = getState();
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
    const state = getState();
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
    const state = getState();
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
              minPlayers: getActiveTierTarget(),
            });
          });
          meta.appendChild(edBtn);

          main.append(title, meta);
          li.appendChild(main);

          const right = document.createElement('div');
          right.className = 'example-item-right';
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
    const state = getState();
    const target = getActiveTierTarget();
    onClearCreditAuto();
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

  function setExampleCardOverride(name, card) {
    exampleCardOverrides.set(String(name || '').toLowerCase(), card);
  }

  function resetPoolsLoaded() {
    examplePoolsLoadedFor = '';
  }

  function resetFormatPools() {
    examplePoolsLoadedFor = '';
    exampleNormalPool = [];
    exampleRlPool = [];
    exampleCedhPool = [];
    exampleVariantSeed = 0;
  }

  function resetAll() {
    exampleBudgetPct = 85;
    exampleIncludeRl = false;
    exampleVariantSeed = 0;
    exampleCardOverrides.clear();
  }

  function setExampleBudgetPct(pct) {
    exampleBudgetPct = pct;
  }

  function setExampleIncludeRl(include) {
    exampleIncludeRl = !!include;
  }

  function bumpExampleVariantSeed() {
    exampleVariantSeed += 1;
  }

  return {
    ensureExamplePoolsLoaded,
    renderExampleStapleLists,
    applyExampleList,
    setExampleCardOverride,
    resetPoolsLoaded,
    resetFormatPools,
    resetAll,
    setExampleBudgetPct,
    setExampleIncludeRl,
    bumpExampleVariantSeed,
  };
}
