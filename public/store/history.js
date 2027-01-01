import { calcPrizeUnitPrice, calcTournament, formatMoney, getFormatMeta, resolveActiveTierCutoff } from '../calc.mjs';

export function createHistoryController({
  els,
  getState,
  getCalcInput,
  getSimulatedPlayers,
  getActiveView,
  listHistory,
  saveTournament,
  fetchTournamentRegistrations,
  updateTournament,
  updateTournamentStatus,
  exportHistoryJson,
  showToast,
  refreshHistoryCount,
  refreshInsightsView,
  onLoadTemplate,
  onDeleteHistoryItem,
  onManageTournament,
}) {
  let cachedHistoryItems = [];
  const expandedHistoryIds = new Set();
  const regsByTournament = new Map();
  const awardsDraftById = new Map();

  function seedAwardsDraft(item) {
    const id = item.id || item._id;
    if (awardsDraftById.has(id)) return awardsDraftById.get(id);
    let rows = [];
    if (Array.isArray(item.awardedPrizes) && item.awardedPrizes.length > 0) {
      const refPrizes = [
        ...(Array.isArray(item.config?.prizes) ? item.config.prizes : []),
        ...(Array.isArray(item.publicPrizes) ? item.publicPrizes : []),
      ];
      const findImg = (name) => {
        const key = String(name || '').trim().toLowerCase();
        if (!key) return null;
        return refPrizes.find((p) => String(p?.name || '').trim().toLowerCase() === key && (p.imageSmall || p.imageUrl)) || null;
      };
      rows = item.awardedPrizes.map((a) => {
        const ref = a.imageSmall || a.imageUrl ? null : findImg(a.prizeName);
        return {
          place: String(a.place || ''),
          prizeName: String(a.prizeName || ''),
          kind: String(a.kind || 'custom'),
          qty: Math.max(1, Math.floor(Number(a.qty) || 1)),
          faceValue: Math.max(0, Number(a.faceValue) || 0),
          recipientName: String(a.recipientName || ''),
          recipientUid: a.recipientUid || null,
          imageSmall: String(a.imageSmall || ref?.imageSmall || ''),
          imageUrl: String(a.imageUrl || ref?.imageUrl || ''),
        };
      });
    } else if (Array.isArray(item.config?.prizes) && item.config.prizes.length > 0) {
      const cur = item.currency || item.config?.currency || 'eur';
      const actual = item.actualPlayers ?? item.config?.players ?? item.plannedPlayers ?? 0;
      const activeCutoff = resolveActiveTierCutoff(item.config.prizes, actual);
      const activePrizes = item.config.prizes.filter(
        (p) => Math.max(0, Math.floor(Number(p?.minPlayers) || 0)) === activeCutoff
      );
      rows = activePrizes.map((p) => {
        const { unitPrice, marketPrice } = calcPrizeUnitPrice(p, cur);
        const val = marketPrice || Number(p.faceValue) || Number(p.marketValue) || unitPrice || 0;
        return {
          place: String(p.place || ''),
          prizeName: String(p.name || ''),
          kind: String(p.kind || 'custom'),
          qty: Math.max(1, Math.floor(Number(p.qty) || 1)),
          faceValue: Math.max(0, Math.round(val * 100) / 100),
          recipientName: '',
          recipientUid: null,
          imageSmall: String(p.imageSmall || ''),
          imageUrl: String(p.imageUrl || ''),
        };
      });
    } else if (Array.isArray(item.publicPrizes) && item.publicPrizes.length > 0) {
      rows = item.publicPrizes.map((p) => ({
        place: String(p.place || ''),
        prizeName: String(p.name || ''),
        kind: String(p.kind || 'custom'),
        qty: Math.max(1, Math.floor(Number(p.qty) || 1)),
        faceValue: Math.max(0, Number(p.faceValue) || 0),
        recipientName: '',
        recipientUid: null,
        imageSmall: String(p.imageSmall || ''),
        imageUrl: String(p.imageUrl || ''),
      }));
    }
    awardsDraftById.set(id, rows);
    return rows;
  }

  function renderHistoryDetailRow(item) {
    const id = item.id || item._id;
    const cur = item.currency || item.config?.currency || 'eur';
    const detailTr = document.createElement('tr');
    detailTr.className = 'hist-detail-row';

    const td = document.createElement('td');
    td.colSpan = 7;

    const panel = document.createElement('div');
    panel.className = 'hist-detail-panel';

    const head = document.createElement('div');
    head.className = 'hist-detail-head';
    const titleWrap = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = 'Premios entregados y destinatarios';
    const sub = document.createElement('span');
    sub.className = 'field-hint';
    const actual = item.actualPlayers ?? item.config?.players ?? item.plannedPlayers ?? 0;
    const liveCalc = item.config ? calcTournament({ ...item.config, players: actual }) : null;
    const cutoffs = liveCalc?.tierCutoffs || item.metrics?.tierCutoffs || [];
    const activeCutoff = liveCalc?.activeTierCutoff ?? item.metrics?.activeTierCutoff ?? 0;
    const tierNote =
      cutoffs.length > 0
        ? `Tramos: Base, ${cutoffs.map((n) => `${n}+`).join(', ')} · Aplicado: ${activeCutoff > 0 ? `${activeCutoff}+` : 'Base'}`
        : '';
    sub.textContent = [tierNote, item.notes ? `Nota: ${item.notes}` : '']
      .filter(Boolean)
      .join(' · ') || 'Registra quién recibió cada premio del torneo.';
    titleWrap.append(title, document.createElement('br'), sub);
    head.appendChild(titleWrap);

    const datalistId = `hist-players-${id}`;
    const datalist = document.createElement('datalist');
    datalist.id = datalistId;
    const cachedRegs = regsByTournament.get(id) || [];
    for (const r of cachedRegs) {
      if (!r?.displayName) continue;
      const opt = document.createElement('option');
      opt.value = r.displayName;
      datalist.appendChild(opt);
    }

    const awards = seedAwardsDraft(item);
    const tableWrap = document.createElement('div');
    tableWrap.className = 'hist-awards-wrap';

    const updateSummarySpan = () => {
      const totalFace = awards.reduce((s, a) => s + (Number(a.faceValue) || 0) * (Number(a.qty) || 1), 0);
      summarySpan.textContent = `${awards.length} ${awards.length === 1 ? 'premio' : 'premios'} · Valor facial total: ${formatMoney(totalFace, cur)}`;
    };

    const renderAwardsBody = () => {
      tableWrap.textContent = '';
      if (awards.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'field-hint';
        empty.textContent = 'Sin premios registrados. Pulsa «+ Añadir entrega» para indicar el premio y el ganador.';
        tableWrap.appendChild(empty);
        updateSummarySpan();
        return;
      }
      const tbl = document.createElement('table');
      tbl.className = 'data-table hist-awards-table';
      const thead = document.createElement('thead');
      thead.innerHTML = '<tr><th>Puesto</th><th>Premio</th><th class="num">Cant.</th><th class="num">Valor</th><th>Entregado a</th><th></th></tr>';
      const tbody = document.createElement('tbody');

      awards.forEach((a, idx) => {
        const rTr = document.createElement('tr');

        const mkCellInput = (val, opts = {}) => {
          const tdCell = document.createElement('td');
          if (opts.num) tdCell.className = 'num';
          const inp = document.createElement('input');
          inp.type = opts.type || 'text';
          inp.className = `mac-input mgr-edit-inp${opts.cls ? ` ${opts.cls}` : ''}`;
          inp.value = String(val ?? '');
          if (opts.placeholder) inp.placeholder = opts.placeholder;
          if (opts.list) inp.setAttribute('list', opts.list);
          if (opts.min !== undefined) inp.min = String(opts.min);
          if (opts.step !== undefined) inp.step = String(opts.step);
          if (opts.maxLength) inp.maxLength = opts.maxLength;
          inp.addEventListener('input', opts.onInput);
          tdCell.appendChild(inp);
          return tdCell;
        };

        const tdPlace = mkCellInput(a.place, {
          cls: 'w-place',
          placeholder: '1º',
          maxLength: 40,
          onInput: (e) => { a.place = e.target.value; },
        });
        const tdPrize = mkCellInput(a.prizeName, {
          placeholder: 'Nombre del premio',
          maxLength: 120,
          onInput: (e) => { a.prizeName = e.target.value; },
        });
        const imgSrc = String(a.imageSmall || a.imageUrl || '').trim();
        if (/^https:\/\//i.test(imgSrc)) {
          const inpEl = tdPrize.firstChild;
          const wrap = document.createElement('div');
          wrap.className = 'prize-name-cell';
          const thumb = document.createElement('img');
          thumb.className = 'prize-mini-thumb';
          thumb.src = imgSrc;
          thumb.alt = a.prizeName || 'Carta';
          thumb.loading = 'lazy';
          wrap.append(thumb, inpEl);
          tdPrize.appendChild(wrap);
        }
        const tdQty = mkCellInput(a.qty, {
          type: 'number',
          num: true,
          cls: 'w-num',
          min: 1,
          step: 1,
          onInput: (e) => {
            a.qty = Math.max(1, Math.floor(Number(e.target.value) || 1));
            updateSummarySpan();
          },
        });
        const tdVal = mkCellInput(a.faceValue, {
          type: 'number',
          num: true,
          cls: 'w-money',
          min: 0,
          step: 'any',
          onInput: (e) => {
            a.faceValue = Math.max(0, Number(e.target.value) || 0);
            updateSummarySpan();
          },
        });
        const tdRec = mkCellInput(a.recipientName, {
          placeholder: 'Nombre del jugador',
          maxLength: 80,
          list: datalistId,
          onInput: (e) => {
            a.recipientName = e.target.value;
            const matched = (regsByTournament.get(id) || []).find(
              (r) => String(r.displayName || '').toLowerCase() === e.target.value.trim().toLowerCase()
            );
            a.recipientUid = matched?.playerUid || null;
          },
        });
        const tdDel = document.createElement('td');
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn-icon';
        delBtn.textContent = '×';
        delBtn.title = 'Quitar entrega';
        delBtn.addEventListener('click', () => {
          awards.splice(idx, 1);
          renderAwardsBody();
        });
        tdDel.appendChild(delBtn);

        rTr.append(tdPlace, tdPrize, tdQty, tdVal, tdRec, tdDel);
        tbody.appendChild(rTr);
      });

      tbl.append(thead, tbody);
      tableWrap.appendChild(tbl);
      updateSummarySpan();
    };

    const foot = document.createElement('div');
    foot.className = 'hist-detail-foot';
    const summarySpan = document.createElement('span');
    summarySpan.className = 'field-hint';
    renderAwardsBody();

    const footBtns = document.createElement('div');
    footBtns.className = 'hist-actions';

    const btnAdd = document.createElement('button');
    btnAdd.type = 'button';
    btnAdd.className = 'mac-btn mac-btn-secondary mac-btn-sm';
    btnAdd.textContent = '+ Añadir entrega';
    btnAdd.addEventListener('click', () => {
      awards.push({ place: '', prizeName: '', kind: 'custom', qty: 1, faceValue: 0, recipientName: '', recipientUid: null });
      renderAwardsBody();
    });

    const btnSave = document.createElement('button');
    btnSave.type = 'button';
    btnSave.className = 'mac-btn mac-btn-primary mac-btn-sm';
    btnSave.textContent = 'Guardar premios entregados';
    btnSave.addEventListener('click', async () => {
      btnSave.disabled = true;
      btnSave.textContent = 'Guardando…';
      try {
        const res = await updateTournament(id, { awardedPrizes: awards });
        if (!res.ok) {
          showToast(res.error || 'No se pudieron guardar los premios entregados.');
          return;
        }
        item.awardedPrizes = res.item.awardedPrizes;
        awardsDraftById.delete(id);
        showToast('Premios entregados guardados.');
        renderHistoryRows();
      } finally {
        btnSave.disabled = false;
        btnSave.textContent = 'Guardar premios entregados';
      }
    });

    footBtns.append(btnAdd, btnSave);
    foot.append(summarySpan, footBtns);
    panel.append(head, datalist, tableWrap, foot);
    td.appendChild(panel);
    detailTr.appendChild(td);
    return detailTr;
  }

  function clearHistoryCache() {
    cachedHistoryItems = [];
    expandedHistoryIds.clear();
    regsByTournament.clear();
    awardsDraftById.clear();
  }

  const STATUS_LABEL = {
    draft: ['Borrador', 'badge-neutral'],
    published: ['Publicado', 'badge-scryfall'],
    in_progress: ['En curso', 'badge-pos'],
    closed: ['Cerrado', 'badge-neutral'],
  };

  function showSaveError(msg = '') {
    if (!els.saveError) return;
    els.saveError.textContent = msg;
    els.saveError.classList.toggle('hidden', !msg);
  }

  function syncSaveRulesUI() {
    const isCmd = String(els.saveFormat?.value || 'commander').toLowerCase() === 'commander';
    els.saveRulesCommander?.classList.toggle('hidden', !isCmd);
    els.saveRules1v1?.classList.toggle('hidden', isCmd);
    els.saveRulesCommander?.querySelectorAll('input, select').forEach((el) => {
      el.disabled = !isCmd;
    });
    els.saveRules1v1?.querySelectorAll('input, select').forEach((el) => {
      el.disabled = isCmd;
    });
  }

  function readSaveTournamentRules(format) {
    const isCmd = String(format || 'commander').toLowerCase() === 'commander';
    const requireTableConfirmation = els.saveRequireConfirm ? Boolean(els.saveRequireConfirm.checked) : true;
    if (isCmd) {
      const num = (el, fallback) => {
        const v = Number(el?.value);
        return Number.isFinite(v) && v >= 0 ? Math.min(100, v) : fallback;
      };
      return {
        scoringMode: els.saveScoringCommander?.value || 'commander_custom',
        points: {
          win: num(els.savePtsWin, 5),
          draw: num(els.savePtsDraw, 1),
          loss: num(els.savePtsLoss, 0),
          bye: num(els.savePtsBye, 5),
        },
        topCut: Number(els.saveTopcutCommander?.value) || 0,
        roundDurationMinutes: Math.min(240, Math.max(10, Math.trunc(Number(els.saveDurationCommander?.value) || 80))),
        requireTableConfirmation,
      };
    }
    return {
      scoringMode: els.saveScoring1v1?.value || 'rcq_mtr',
      points: { win: 3, draw: 1, loss: 0, bye: 3 },
      topCut: Number(els.saveTopcut1v1?.value) || 0,
      roundDurationMinutes: Math.min(240, Math.max(10, Math.trunc(Number(els.saveDuration1v1?.value) || 50))),
      requireTableConfirmation,
    };
  }

  function updateSavePreview() {
    const state = getState();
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

  function renderHistoryRows() {
    const items = cachedHistoryItems;
    const hasItems = items.length > 0;
    els.historyEmpty.classList.toggle('hidden', hasItems);
    els.historyTableWrap.classList.toggle('hidden', !hasItems);
    els.historyTbody.textContent = '';

    for (const item of items) {
      const id = item.id || item._id;
      const isExpanded = expandedHistoryIds.has(id);
      const tr = document.createElement('tr');
      tr.className = `hist-row is-clickable${isExpanded ? ' is-expanded' : ''}`;
      tr.addEventListener('click', async () => {
        if (expandedHistoryIds.has(id)) {
          expandedHistoryIds.delete(id);
          renderHistoryRows();
          return;
        }
        expandedHistoryIds.add(id);
        renderHistoryRows();
        if (!regsByTournament.has(id) && typeof fetchTournamentRegistrations === 'function') {
          regsByTournament.set(id, []);
          const res = await fetchTournamentRegistrations(id);
          if (res?.ok) {
            regsByTournament.set(id, res.registrations || []);
            if (expandedHistoryIds.has(id)) renderHistoryRows();
          }
        }
      });

      const cur = item.currency || item.config?.currency || 'eur';
      const actual = item.actualPlayers ?? item.config?.players ?? 0;
      const planned = item.plannedPlayers ?? actual;
      const delta = actual - planned;
      const liveCalc = item.config ? calcTournament({ ...item.config, players: actual }) : null;
      const m = liveCalc || item.metrics || {};
      const tierCutoffs = liveCalc?.tierCutoffs || item.metrics?.tierCutoffs || [];
      const activeTierCutoff = liveCalc?.activeTierCutoff ?? item.metrics?.activeTierCutoff ?? 0;

      // Date + chevron
      const tdDate = document.createElement('td');
      tdDate.className = 'hist-date';
      const chev = document.createElement('span');
      chev.className = 'hist-chevron';
      chev.setAttribute('aria-hidden', 'true');
      chev.textContent = isExpanded ? '▾' : '▸';
      tdDate.append(chev, ` ${item.playedAt || '—'}`);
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
      const [stText, stCls] = STATUS_LABEL[item.status] || STATUS_LABEL.draft;
      const stBadge = document.createElement('span');
      stBadge.className = `badge ${stCls}`;
      stBadge.textContent = stText;
      sub.append(fmtBadge, evtBadge, stBadge);

      if (Number(item.registeredCount) > 0) {
        const regBadge = document.createElement('span');
        regBadge.className = 'badge badge-pos';
        regBadge.textContent = `${item.registeredCount} inscr.`;
        sub.appendChild(regBadge);
      }

      if (Array.isArray(item.awardedPrizes) && item.awardedPrizes.length > 0) {
        const awBadge = document.createElement('span');
        awBadge.className = 'badge badge-voucher';
        awBadge.textContent = `${item.awardedPrizes.length} entr.`;
        sub.appendChild(awBadge);
      }

      if (tierCutoffs.length > 0) {
        const tierBadge = document.createElement('span');
        tierBadge.className = `badge ${activeTierCutoff > 0 ? 'badge-pos' : 'badge-neutral'}`;
        tierBadge.textContent =
          activeTierCutoff > 0
            ? `Tramo ${activeTierCutoff}+`
            : `Base · Tramos ${tierCutoffs.join('/')}`;
        sub.appendChild(tierBadge);
      }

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
      actWrap.addEventListener('click', (e) => e.stopPropagation());

      if (item.status !== 'closed') {
        const btnManage = document.createElement('button');
        btnManage.type = 'button';
        btnManage.className = 'mac-btn mac-btn-primary mac-btn-sm';
        btnManage.textContent = 'Gestionar';
        btnManage.addEventListener('click', () => onManageTournament?.(id));
        actWrap.appendChild(btnManage);
      }

      const btnLoad = document.createElement('button');
      btnLoad.type = 'button';
      btnLoad.className = 'mac-btn mac-btn-secondary mac-btn-sm';
      btnLoad.textContent = 'Cargar plantilla';
      btnLoad.addEventListener('click', () => onLoadTemplate(item));

      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'btn-icon';
      btnDel.textContent = '×';
      btnDel.title = `Eliminar ${item.name}`;
      btnDel.setAttribute('aria-label', `Eliminar ${item.name}`);
      btnDel.addEventListener('click', async () => {
        await onDeleteHistoryItem(id);
      });

      actWrap.append(btnLoad, btnDel);
      tdAct.appendChild(actWrap);
      tr.appendChild(tdAct);

      els.historyTbody.appendChild(tr);
      if (isExpanded) {
        els.historyTbody.appendChild(renderHistoryDetailRow(item));
      }
    }
  }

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
    const nonDrafts = items.filter((t) => t.status !== 'draft');
    for (const t of nonDrafts) {
      awardsDraftById.delete(t.id || t._id);
    }
    cachedHistoryItems = nonDrafts;
    if (
      fmtVal === 'all' &&
      filters.eventType === 'all' &&
      !filters.from &&
      !filters.to &&
      !filters.q
    ) {
      els.historyCount.textContent = String(nonDrafts.length);
    }
    renderHistoryRows();
  }

  function renderDraftRows(drafts) {
    if (!els.draftsTbody) return;
    const hasItems = drafts.length > 0;
    els.draftsEmpty?.classList.toggle('hidden', hasItems);
    els.draftsTableWrap?.classList.toggle('hidden', !hasItems);
    els.draftsTbody.textContent = '';

    for (const item of drafts) {
      const id = item.id || item._id;
      const cur = item.currency || item.config?.currency || 'eur';
      const m = item.metrics || calcTournament(item.config || item);
      const cap = item.capacity ?? item.plannedPlayers ?? item.config?.players ?? 0;

      const tr = document.createElement('tr');
      const tdDate = document.createElement('td');
      tdDate.className = 'hist-date';
      tdDate.textContent = item.playedAt || '—';

      const tdName = document.createElement('td');
      const titleEl = document.createElement('div');
      titleEl.className = 'prize-name';
      titleEl.textContent = item.name || 'Borrador';
      const sub = document.createElement('div');
      sub.className = 'prize-sub';
      const fmtBadge = document.createElement('span');
      fmtBadge.className = 'badge badge-scryfall';
      fmtBadge.textContent = String(item.format || 'modern').toUpperCase();
      const stBadge = document.createElement('span');
      stBadge.className = 'badge badge-neutral';
      stBadge.textContent = 'Borrador';
      sub.append(fmtBadge, stBadge);
      tdName.append(titleEl, sub);

      const tdCap = document.createElement('td');
      tdCap.textContent = cap > 0 ? `${cap} jug.` : '—';

      const tdEntry = document.createElement('td');
      tdEntry.className = 'num';
      tdEntry.textContent = formatMoney(m.entryFee || 0, cur);

      const tdCost = document.createElement('td');
      tdCost.className = 'num';
      const costVal = document.createElement('div');
      costVal.textContent = formatMoney(m.totalCost || 0, cur);
      const pvpSub = document.createElement('div');
      pvpSub.className = 'hist-sub-num';
      pvpSub.textContent = `PVP ${formatMoney(m.prizeMarket || m.prizeMarketTotal || 0, cur)}`;
      tdCost.append(costVal, pvpSub);

      const tdAct = document.createElement('td');
      const actWrap = document.createElement('div');
      actWrap.className = 'hist-actions';

      const btnPub = document.createElement('button');
      btnPub.type = 'button';
      btnPub.className = 'mac-btn mac-btn-primary mac-btn-sm';
      btnPub.textContent = 'Publicar';
      btnPub.addEventListener('click', async () => {
        if (typeof updateTournamentStatus !== 'function') return;
        btnPub.disabled = true;
        btnPub.textContent = 'Publicando…';
        try {
          const res = await updateTournamentStatus(id, 'published');
          if (!res?.ok) {
            showToast(res?.error || 'No se pudo publicar el borrador.');
            return;
          }
          showToast('Torneo publicado y listo para inscripciones.');
          await refreshHistoryCount();
          await refreshDraftsView();
          onManageTournament?.(id);
        } finally {
          btnPub.disabled = false;
          btnPub.textContent = 'Publicar';
        }
      });

      const btnEdit = document.createElement('button');
      btnEdit.type = 'button';
      btnEdit.className = 'mac-btn mac-btn-secondary mac-btn-sm';
      btnEdit.textContent = 'Editar';
      btnEdit.addEventListener('click', () => onLoadTemplate(item));

      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'btn-icon';
      btnDel.textContent = '×';
      btnDel.title = `Eliminar ${item.name}`;
      btnDel.setAttribute('aria-label', `Eliminar ${item.name}`);
      btnDel.addEventListener('click', async () => {
        await onDeleteHistoryItem(id);
      });

      actWrap.append(btnPub, btnEdit, btnDel);
      tdAct.appendChild(actWrap);

      tr.append(tdDate, tdName, tdCap, tdEntry, tdCost, tdAct);
      els.draftsTbody.appendChild(tr);
    }
  }

  async function refreshDraftsView() {
    const { items } = await listHistory({});
    const drafts = items.filter((t) => t.status === 'draft');
    if (els.draftsCount) els.draftsCount.textContent = String(drafts.length);
    renderDraftRows(drafts);
  }

  // Wire Save Dialog & History Filter events
  els.btnOpenSave.addEventListener('click', () => {
    const state = getState();
    const today = new Date().toISOString().slice(0, 10);
    const meta = getFormatMeta(state.format);
    els.saveDate.value = today;
    if (els.saveFormat) els.saveFormat.value = meta.id;
    if (els.saveEventType) els.saveEventType.value = state.eventType || meta.defaultEventType || 'weekly';
    if (!els.saveName.value.trim()) {
      els.saveName.value = `Torneo ${meta.label}`;
    }
    els.savePlanned.value = String(state.players);
    els.saveActual.value = String(getSimulatedPlayers() ?? state.players);
    showSaveError('');
    syncSaveRulesUI();
    updateSavePreview();
    if (typeof els.saveDialog.showModal === 'function') {
      els.saveDialog.showModal();
    }
  });

  document.querySelectorAll('[data-save-cmd-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const isCedh = btn.dataset.saveCmdPreset === 'cedh';
      if (els.savePtsWin) els.savePtsWin.value = isCedh ? '5' : '3';
      if (els.savePtsDraw) els.savePtsDraw.value = '1';
      if (els.savePtsLoss) els.savePtsLoss.value = '0';
      if (els.savePtsBye) els.savePtsBye.value = isCedh ? '5' : '3';
    });
  });

  els.saveActual.addEventListener('input', updateSavePreview);
  els.saveFormat?.addEventListener('change', () => {
    syncSaveRulesUI();
    updateSavePreview();
  });
  els.saveDialogClose.addEventListener('click', () => els.saveDialog.close());
  els.saveDialog.addEventListener('click', (e) => {
    if (e.target === els.saveDialog) els.saveDialog.close();
  });

  els.saveForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showSaveError('');
    const state = getState();
    const actualPlayers = Math.max(0, Math.floor(Number(els.saveActual.value) || 0));
    const plannedPlayers = Math.max(0, Math.floor(Number(els.savePlanned.value) || 0));
    const selectedFmt = els.saveFormat?.value || state.format || 'commander';
    const payload = {
      name: els.saveName.value.trim(),
      playedAt: els.saveDate.value,
      format: selectedFmt,
      eventType: els.saveEventType.value,
      status: els.saveStatus?.value === 'published' ? 'published' : 'draft',
      tournamentRules: readSaveTournamentRules(selectedFmt),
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
    const submitBtn = els.btnConfirmSave;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Guardando…';
    }
    try {
      const saved = await saveTournament(payload);
      els.saveDialog.close();
      els.saveName.value = '';
      els.saveTags.value = '';
      els.saveNotes.value = '';
      showToast(
        payload.status === 'published'
          ? 'Torneo creado y publicado con QR y código único.'
          : 'Torneo creado como borrador.'
      );
      await refreshHistoryCount();
      if (getActiveView() === 'history') refreshHistoryView();
      if (getActiveView() === 'drafts') refreshDraftsView();
      if (getActiveView() === 'insights') refreshInsightsView();
      if (payload.status === 'published' && saved?.item?.id) {
        onManageTournament?.(saved.item.id);
      }
    } catch (err) {
      const msg = err?.message || 'No se pudo crear el torneo.';
      showSaveError(msg);
      showToast(msg);
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Guardar torneo';
      }
    }
  });

  [els.histFormat, els.histEventType, els.histFrom, els.histTo].filter(Boolean).forEach((el) => {
    el.addEventListener('change', refreshHistoryView);
  });
  els.histQ.addEventListener('input', refreshHistoryView);

  els.btnExportHistory.addEventListener('click', () => {
    exportHistoryJson(cachedHistoryItems);
    showToast('Historial exportado a JSON');
  });

  return {
    updateSavePreview,
    refreshHistoryView,
    refreshDraftsView,
    clearHistoryCache,
  };
}
