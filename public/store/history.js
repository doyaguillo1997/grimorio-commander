import { calcTournament, formatMoney, getFormatMeta } from '../calc.mjs';

export function createHistoryController({
  els,
  getState,
  getCalcInput,
  getSimulatedPlayers,
  getActiveView,
  listHistory,
  saveTournament,
  exportHistoryJson,
  showToast,
  refreshHistoryCount,
  refreshInsightsView,
  onLoadTemplate,
  onDeleteHistoryItem,
  onManageTournament,
}) {
  let cachedHistoryItems = [];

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

  function clearHistoryCache() {
    cachedHistoryItems = [];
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

      const btnManage = document.createElement('button');
      btnManage.type = 'button';
      btnManage.className = 'mac-btn mac-btn-primary mac-btn-sm';
      btnManage.textContent = 'Gestionar';
      btnManage.addEventListener('click', () => onManageTournament?.(item.id || item._id));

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
        await onDeleteHistoryItem(item.id || item._id);
      });

      actWrap.append(btnManage, btnLoad, btnDel);
      tdAct.appendChild(actWrap);
      tr.appendChild(tdAct);

      els.historyTbody.appendChild(tr);
    }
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
      submitBtn.textContent = 'Creando…';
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
        submitBtn.textContent = 'Crear torneo';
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
    clearHistoryCache,
  };
}
