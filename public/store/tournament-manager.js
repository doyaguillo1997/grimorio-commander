import { calcPrizeUnitPrice, formatMoney, getPlaceMultiplier } from '../calc.mjs';
import { makeId } from './constants.js';

const STATUS_META = {
  draft: { label: 'Borrador', cls: 'badge-neutral' },
  published: { label: 'Publicado', cls: 'badge-scryfall' },
  in_progress: { label: 'En curso', cls: 'badge-pos' },
  closed: { label: 'Cerrado', cls: 'badge-neutral' },
};

const PRIZE_KIND_LABELS = [
  ['voucher', 'Vale tienda'],
  ['sealed', 'Sellado'],
  ['card', 'Carta'],
  ['raffle', 'Sorteo'],
  ['custom', 'Otro'],
];

const VIA_LABELS = {
  qr: 'QR',
  code: 'Código',
  store_directory: 'Tienda',
  store_auto: 'Auto-tienda',
  store_staff: 'Mostrador',
};

const REG_STATUS_LABELS = {
  registered: ['Inscrito', 'badge-scryfall'],
  checked_in: ['Check-in', 'badge-pos'],
  dropped: ['Drop', 'badge-missing'],
};

function renderSafeSvg(container, svgMarkup) {
  if (!container) return;
  container.textContent = '';
  if (!svgMarkup || typeof svgMarkup !== 'string') return;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgMarkup, 'image/svg+xml');
    const svg = doc.documentElement;
    if (svg && svg.nodeName.toLowerCase() === 'svg') {
      container.appendChild(document.importNode(svg, true));
    }
  } catch {
    // ignore malformed SVG
  }
}

export function createTournamentManagerController({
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
  getActiveWorkspaceUid = () => '',
  isStoreActivated = () => true,
  onEditTournamentInCreator,
  onOpenOrgProfile,
  refreshHistoryCount,
  showToast,
}) {
  let tournaments = [];
  let activeId = '';
  let activeTournament = null;
  let activeQr = null;
  let activeRegistrations = [];
  let storePlayers = [];
  let editPrizes = [];
  let pollTimer = null;
  let activeSubtab = 'manage';

  function clearQrState() {
    activeQr = null;
    if (els.mgrQrSvg) els.mgrQrSvg.textContent = '';
    if (els.mgrJoinCode) els.mgrJoinCode.textContent = '------';
    if (els.qrFsSvg) els.qrFsSvg.textContent = '';
    if (els.qrFsCode) els.qrFsCode.textContent = '------';
  }

  function renderStepper(status) {
    if (!els.mgrStepper) return;
    const order = ['published', 'in_progress', 'closed'];
    const currentIdx = order.indexOf(String(status || '').toLowerCase());
    els.mgrStepper.querySelectorAll('.mgr-step').forEach((li, idx) => {
      li.classList.toggle('is-done', currentIdx >= 0 && idx < currentIdx);
      li.classList.toggle('is-current', idx === currentIdx);
      li.classList.toggle('is-upcoming', currentIdx < 0 || idx > currentIdx);
      if (idx === currentIdx) li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    });
  }

  async function setManagerSubtab(nextTab) {
    const tab = nextTab === 'join' ? 'join' : 'manage';
    activeSubtab = tab;
    els.mgrSubtabs?.querySelectorAll('[data-mgr-tab]').forEach((btn) => {
      const isActive = btn.dataset.mgrTab === tab;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });
    els.mgrPanelManage?.classList.toggle('hidden', tab !== 'manage');
    els.mgrPanelJoin?.classList.toggle('hidden', tab !== 'join');
    if (tab === 'join') {
      if (activeId && activeTournament && activeTournament.status !== 'closed') {
        const qrRes = await fetchTournamentQr(activeId);
        if (activeSubtab !== 'join') return;
        if (qrRes?.ok) activeQr = qrRes;
        else showToast(qrRes?.error || 'No se pudo cargar el código QR.');
        renderHeaderAndQr();
      }
    } else {
      clearQrState();
    }
  }

  function setActiveTournamentId(id) {
    activeId = String(id || '').trim();
  }

  function prizeToEditableRow(p, currency) {
    const { unitPrice, marketPrice } = calcPrizeUnitPrice(p, currency);
    return {
      ...p,
      id: p.id || makeId(),
      place: String(p.place || ''),
      name: String(p.name || ''),
      kind: PRIZE_KIND_LABELS.some(([k]) => k === p.kind) ? p.kind : 'custom',
      qty: Math.max(1, Math.floor(Number(p.qty) || 1)),
      _market: Math.round((Number(marketPrice ?? p.faceValue ?? p.marketValue ?? 0) || 0) * 100) / 100,
      _cost: Math.round((Number(unitPrice ?? p.manualCost ?? p.manualPrice ?? 0) || 0) * 100) / 100,
    };
  }

  function seedEditPrizesFromTournament(t) {
    const cur = t?.currency || 'eur';
    if (Array.isArray(t?.config?.prizes) && t.config.prizes.length > 0) {
      return t.config.prizes.map((p) => prizeToEditableRow(p, cur));
    }
    if (Array.isArray(t?.publicPrizes) && t.publicPrizes.length > 0) {
      return t.publicPrizes.map((p) => prizeToEditableRow(p, cur));
    }
    return [];
  }

  function serializeEditablePrizes(rows, currency = 'eur') {
    const cur = String(currency || 'eur').toLowerCase() === 'usd' ? 'usd' : 'eur';
    return rows
      .filter((r) => String(r.name || '').trim() || String(r.place || '').trim())
      .map((r) => {
        const market = Math.max(0, Number(r._market) || 0);
        const cost = Math.max(0, Number(r._cost) || 0);
        const qty = Math.max(1, Math.floor(Number(r.qty) || 1));
        const base = { ...r };
        delete base._market;
        delete base._cost;
        base.place = String(r.place || '').trim() || '1º';
        base.name = String(r.name || '').trim() || 'Premio';
        base.kind = PRIZE_KIND_LABELS.some(([k]) => k === r.kind) ? r.kind : 'custom';
        base.qty = qty;
        if (base.kind === 'voucher') {
          base.faceValue = market;
          base.storeMarginPct =
            market > 0 ? Math.max(0, Math.min(95, Math.round((1 - cost / market) * 1000) / 10)) : 0;
        } else if (base.kind === 'card') {
          const priceKey = base.finish === 'foil' ? `${cur}_foil` : cur;
          base.manualPrice = cost;
          base.marketValue = market;
          base.prices =
            base.prices && typeof base.prices === 'object'
              ? { ...base.prices }
              : { eur: null, eur_foil: null, usd: null, usd_foil: null };
          base.prices[priceKey] = market;
        } else {
          base.marketValue = market;
          base.manualCost = cost;
          base.manualPrice = cost;
        }
        return base;
      });
  }

  function renderActiveList() {
    if (!els.mgrActiveList) return;
    els.mgrActiveList.textContent = '';
    for (const t of tournaments) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `mgr-active-card${t.id === activeId ? ' is-selected' : ''}`;
      const st = STATUS_META[t.status] || STATUS_META.draft;
      const cur = t.currency || 'eur';
      const entry = Number(t.entryFee ?? t.metrics?.entryFee ?? 0) || 0;
      const regCount = Number(t.registeredCount) || 0;
      const cap = Number(t.capacity ?? t.plannedPlayers ?? 0) || 0;

      const head = document.createElement('div');
      head.className = 'mgr-active-card-head';
      const title = document.createElement('strong');
      title.className = 'mgr-active-card-title';
      title.textContent = t.name || 'Torneo';
      const badge = document.createElement('span');
      badge.className = `badge ${st.cls}`;
      badge.textContent = st.label;
      head.append(title, badge);

      const meta = document.createElement('div');
      meta.className = 'mgr-active-card-meta';
      meta.textContent = `${String(t.format || 'commander').toUpperCase()} · ${t.playedAt || 'Sin fecha'}`;

      const stats = document.createElement('div');
      stats.className = 'mgr-active-card-stats';
      stats.textContent = `${regCount}/${cap > 0 ? cap : '∞'} apunt. · ${formatMoney(entry, cur)} · Est. ${formatMoney(entry * regCount, cur)}`;

      card.append(head, meta, stats);
      card.addEventListener('click', async () => {
        if (activeId === t.id) return;
        activeId = t.id;
        clearQrState();
        if (activeSubtab !== 'manage') await setManagerSubtab('manage');
        renderActiveList();
        renderSelector();
        await loadActiveDetails({ includeQr: false });
      });
      els.mgrActiveList.appendChild(card);
    }
  }

  function renderKpis() {
    const t = activeTournament;
    if (!t) return;
    const cur = t.currency || 'eur';
    const activeRegs = activeRegistrations.filter((r) => r.status !== 'dropped');
    const checkedInRegs = activeRegs.filter((r) => r.status === 'checked_in');
    const paidRegs = activeRegs.filter((r) => r.paid);
    const regCount = activeRegs.length;
    const cap = Math.max(0, Math.floor(Number(els.mgrEditCapacity?.value ?? t.capacity ?? t.plannedPlayers ?? 0) || 0));
    const entry = Math.max(0, Number(els.mgrEditEntry?.value ?? t.entryFee ?? t.metrics?.entryFee ?? 0) || 0);
    const extraCosts = Number(t.config?.extraCosts ?? t.metrics?.extraCosts ?? 0) || 0;
    const matPerPlayer = Number(t.metrics?.limitedMaterialPerPlayer ?? 0) || 0;

    let prizeCost = 0;
    let prizeMarket = 0;
    const refPlayers = Math.max(1, regCount > 0 ? regCount : cap || 1);
    for (const r of editPrizes) {
      const mult = getPlaceMultiplier(r.place, refPlayers);
      const qty = Math.max(1, Math.floor(Number(r.qty) || 1));
      prizeCost += (Number(r._cost) || 0) * qty * mult;
      prizeMarket += (Number(r._market) || 0) * qty * mult;
    }

    const totalCost = prizeCost + extraCosts + matPerPlayer * regCount;
    const estRevenue = entry * regCount;
    const plannedRevenue = entry * cap;
    const estProfit = estRevenue - totalCost;
    const plannedProfit = plannedRevenue - (prizeCost + extraCosts + matPerPlayer * cap);

    if (els.mgrKpiRegistered) {
      els.mgrKpiRegistered.textContent = cap > 0 ? `${regCount} / ${cap}` : String(regCount);
    }
    if (els.mgrKpiRegisteredMeta) {
      els.mgrKpiRegisteredMeta.textContent = `${checkedInRegs.length} check-in · ${paidRegs.length} pagados`;
    }
    if (els.mgrKpiRevenue) {
      els.mgrKpiRevenue.textContent = formatMoney(estRevenue, cur);
    }
    if (els.mgrKpiRevenueMeta) {
      els.mgrKpiRevenueMeta.textContent =
        cap > 0
          ? `Aforo completo: ${formatMoney(plannedRevenue, cur)}`
          : `Entrada: ${formatMoney(entry, cur)} / jug.`;
    }
    if (els.mgrKpiCost) {
      els.mgrKpiCost.textContent = formatMoney(totalCost, cur);
    }
    if (els.mgrKpiCostMeta) {
      els.mgrKpiCostMeta.textContent = `PVP premios: ${formatMoney(prizeMarket, cur)}`;
    }
    if (els.mgrKpiProfit) {
      els.mgrKpiProfit.textContent = formatMoney(estProfit, cur);
      els.mgrKpiProfit.className = `kpi-value ${estProfit >= 0 ? 'is-pos' : 'is-neg'}`;
    }
    if (els.mgrKpiProfitMeta) {
      els.mgrKpiProfitMeta.textContent =
        cap > 0 ? `Plan (${cap} jug.): ${formatMoney(plannedProfit, cur)}` : `Entrada: ${formatMoney(entry, cur)}`;
    }
  }

  function renderEditPrizes() {
    if (!els.mgrEditPrizesBody) return;
    els.mgrEditPrizesBody.textContent = '';
    const hasPrizes = editPrizes.length > 0;
    els.mgrEditPrizesEmpty?.classList.toggle('hidden', hasPrizes);

    editPrizes.forEach((row, idx) => {
      const tr = document.createElement('tr');
      tr.className = 'mgr-prize-edit-row';

      const makeInput = (type, value, opts = {}) => {
        const inp = document.createElement('input');
        inp.type = type;
        inp.className = `mac-input mgr-edit-inp${opts.cls ? ` ${opts.cls}` : ''}`;
        inp.value = String(value ?? '');
        if (opts.min !== undefined) inp.min = String(opts.min);
        if (opts.step !== undefined) inp.step = String(opts.step);
        if (opts.maxLength !== undefined) inp.maxLength = opts.maxLength;
        if (opts.placeholder) inp.placeholder = opts.placeholder;
        return inp;
      };

      const tdPlace = document.createElement('td');
      const placeInp = makeInput('text', row.place, { cls: 'w-place', maxLength: 40, placeholder: '1º' });
      placeInp.addEventListener('input', () => {
        row.place = placeInp.value;
        renderKpis();
      });
      tdPlace.appendChild(placeInp);

      const tdName = document.createElement('td');
      const nameInp = makeInput('text', row.name, { maxLength: 120, placeholder: 'Premio' });
      nameInp.addEventListener('input', () => {
        row.name = nameInp.value;
      });
      const imgSrc = String(row.imageSmall || row.imageUrl || '').trim();
      if (/^https:\/\//i.test(imgSrc)) {
        const wrap = document.createElement('div');
        wrap.className = 'prize-name-cell';
        const thumb = document.createElement('img');
        thumb.className = 'prize-mini-thumb';
        thumb.src = imgSrc;
        thumb.alt = row.name || 'Carta';
        thumb.loading = 'lazy';
        wrap.append(thumb, nameInp);
        tdName.appendChild(wrap);
      } else {
        tdName.appendChild(nameInp);
      }

      const tdKind = document.createElement('td');
      const kindSel = document.createElement('select');
      kindSel.className = 'mac-select mgr-edit-sel';
      const allowVouchers = isStoreActivated();
      for (const [k, label] of PRIZE_KIND_LABELS) {
        if (k === 'voucher' && !allowVouchers && row.kind !== 'voucher') continue;
        const opt = new Option(label, k);
        if (row.kind === k) opt.selected = true;
        kindSel.appendChild(opt);
      }
      kindSel.addEventListener('change', () => {
        row.kind = kindSel.value;
      });
      tdKind.appendChild(kindSel);

      const tdQty = document.createElement('td');
      tdQty.className = 'num';
      const qtyInp = makeInput('number', row.qty, { cls: 'w-num', min: 1, step: 1 });
      qtyInp.addEventListener('input', () => {
        row.qty = Math.max(1, Math.floor(Number(qtyInp.value) || 1));
        renderKpis();
      });
      tdQty.appendChild(qtyInp);

      const tdMarket = document.createElement('td');
      tdMarket.className = 'num';
      const marketInp = makeInput('number', row._market, { cls: 'w-money', min: 0, step: 'any' });
      marketInp.addEventListener('input', () => {
        row._market = Math.max(0, Number(marketInp.value) || 0);
        renderKpis();
      });
      tdMarket.appendChild(marketInp);

      const tdCost = document.createElement('td');
      tdCost.className = 'num';
      const costInp = makeInput('number', row._cost, { cls: 'w-money', min: 0, step: 'any' });
      costInp.addEventListener('input', () => {
        row._cost = Math.max(0, Number(costInp.value) || 0);
        renderKpis();
      });
      tdCost.appendChild(costInp);

      const tdDel = document.createElement('td');
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-icon';
      delBtn.textContent = '×';
      delBtn.title = 'Quitar premio';
      delBtn.addEventListener('click', () => {
        editPrizes.splice(idx, 1);
        renderEditPrizes();
        renderKpis();
      });
      tdDel.appendChild(delBtn);

      tr.append(tdPlace, tdName, tdKind, tdQty, tdMarket, tdCost, tdDel);
      els.mgrEditPrizesBody.appendChild(tr);
    });
  }

  function syncEditForm(t) {
    if (!t) return;
    if (els.mgrEditEntry) {
      els.mgrEditEntry.value = String(Number(t.entryFee ?? t.metrics?.entryFee ?? 0) || 0);
    }
    if (els.mgrEditCapacity) {
      els.mgrEditCapacity.value = String(Math.max(0, Math.floor(Number(t.capacity ?? t.plannedPlayers ?? 0) || 0)));
    }
    editPrizes = seedEditPrizesFromTournament(t);
    renderEditPrizes();
    renderKpis();
  }

  function renderSelector() {
    if (!els.mgrTournamentSelect) return;
    els.mgrTournamentSelect.textContent = '';
    for (const t of tournaments) {
      const st = STATUS_META[t.status]?.label || 'Borrador';
      const opt = new Option(`${t.name} · ${t.playedAt || ''} (${st})`, t.id);
      if (t.id === activeId) opt.selected = true;
      els.mgrTournamentSelect.appendChild(opt);
    }
  }

  function syncRulesForm(t) {
    if (!t) return;
    const isCmd = String(t.format || 'commander').toLowerCase() === 'commander';
    const rules = t.tournamentRules || {};
    const pts = rules.points || {};
    const vis = t.publicVisibility || {};
    const isClosed = t.status === 'closed';

    if (els.mgrRulesFormatHint) {
      els.mgrRulesFormatHint.textContent = isCmd
        ? 'Commander (mesas de 4)'
        : `Formato 1v1 (${String(t.format || '').toUpperCase()})`;
    }
    els.mgrRulesCommander?.classList.toggle('hidden', !isCmd);
    els.mgrRules1v1?.classList.toggle('hidden', isCmd);

    if (isCmd) {
      if (els.mgrScoringCommander) els.mgrScoringCommander.value = rules.scoringMode || 'commander_custom';
      if (els.mgrPtsWin) els.mgrPtsWin.value = String(pts.win ?? 5);
      if (els.mgrPtsDraw) els.mgrPtsDraw.value = String(pts.draw ?? 1);
      if (els.mgrPtsLoss) els.mgrPtsLoss.value = String(pts.loss ?? 0);
      if (els.mgrPtsBye) els.mgrPtsBye.value = String(pts.bye ?? 5);
      if (els.mgrTopcutCommander) els.mgrTopcutCommander.value = String(rules.topCut ?? 0);
      if (els.mgrDurationCommander) els.mgrDurationCommander.value = String(rules.roundDurationMinutes ?? 80);
    } else {
      if (els.mgrScoring1v1) els.mgrScoring1v1.value = rules.scoringMode || 'rcq_mtr';
      if (els.mgrTopcut1v1) els.mgrTopcut1v1.value = String(rules.topCut ?? 0);
      if (els.mgrDuration1v1) els.mgrDuration1v1.value = String(rules.roundDurationMinutes ?? 50);
    }

    if (els.mgrRequireConfirm) els.mgrRequireConfirm.checked = rules.requireTableConfirmation !== false;
    if (els.mgrAllowSelfJoin) els.mgrAllowSelfJoin.checked = rules.allowSelfJoin !== false;
    if (els.mgrAllowLate) els.mgrAllowLate.checked = Boolean(rules.allowLateEntry);
    if (els.mgrVisCount) els.mgrVisCount.checked = vis.showRegisteredCount !== false;
    if (els.mgrVisAttendees) els.mgrVisAttendees.checked = Boolean(vis.showAttendeesList);
    if (els.mgrVisStandings) els.mgrVisStandings.checked = Boolean(vis.showStandings);
    if (els.btnMgrSaveRules) els.btnMgrSaveRules.disabled = isClosed;
  }

  function renderHeaderAndQr() {
    const t = activeTournament;
    if (!t) return;
    const st = STATUS_META[t.status] || STATUS_META.draft;
    if (els.mgrStatusBadge) {
      els.mgrStatusBadge.className = `badge ${st.cls}`;
      els.mgrStatusBadge.textContent = st.label;
    }

    renderStepper(t.status);

    const canRevertToDraft =
      t.status === 'published' ||
      (t.status === 'in_progress' && (Number(t.currentRound) || 0) <= 1);
    els.btnMgrPublish?.classList.toggle('hidden', t.status !== 'draft');
    els.btnMgrDraft?.classList.toggle('hidden', !canRevertToDraft);
    els.btnMgrStart?.classList.toggle('hidden', t.status !== 'published' && t.status !== 'draft');
    els.btnMgrClose?.classList.toggle('hidden', t.status === 'closed');
    if (els.btnMgrRegenQr) els.btnMgrRegenQr.disabled = t.status === 'closed';
    if (els.btnMgrFullscreenQr) els.btnMgrFullscreenQr.disabled = t.status === 'closed';

    if (els.mgrJoinTitle) els.mgrJoinTitle.textContent = t.name || 'Únete al torneo';
    if (els.mgrJoinMeta) {
      els.mgrJoinMeta.textContent = `${String(t.format || 'commander').toUpperCase()} · ${t.playedAt || ''}`;
    }

    if (els.mgrEventTitle) els.mgrEventTitle.textContent = t.name || 'Jugadores inscritos';
    if (els.mgrEventMeta) {
      const capLabel = Number(t.capacity) > 0 ? `Aforo: ${t.capacity}` : 'Sin límite de plazas';
      els.mgrEventMeta.textContent = `${String(t.format || 'commander').toUpperCase()} · ${t.playedAt || ''} · ${capLabel}`;
    }

    if (activeSubtab === 'join' && activeQr?.qrSvg) {
      renderSafeSvg(els.mgrQrSvg, activeQr.qrSvg);
      if (els.mgrJoinCode) els.mgrJoinCode.textContent = activeQr.joinCodeFormatted || activeQr.joinCode || '------';
    } else {
      if (els.mgrQrSvg) els.mgrQrSvg.textContent = '';
      if (els.mgrJoinCode) els.mgrJoinCode.textContent = '------';
    }

    const activeRegs = activeRegistrations.filter((r) => r.status !== 'dropped');
    const checkedInRegs = activeRegs.filter((r) => r.status === 'checked_in');
    if (els.mgrCountReg) {
      els.mgrCountReg.textContent = Number(t.capacity) > 0
        ? `${activeRegs.length} / ${t.capacity} inscritos`
        : `${activeRegs.length} inscritos`;
    }
    if (els.mgrCountCheckin) {
      els.mgrCountCheckin.textContent = `${checkedInRegs.length} check-in`;
    }

    syncRulesForm(t);
  }

  function renderStorePlayersSelect() {
    if (!els.mgrStorePlayerSelect) return;
    els.mgrStorePlayerSelect.textContent = '';
    els.mgrStorePlayerSelect.appendChild(new Option('Añadir jugador habitual…', ''));
    const registeredUids = new Set(
      activeRegistrations
        .filter((r) => r.status !== 'dropped' && r.playerUid)
        .map((r) => String(r.playerUid))
    );
    for (const sp of storePlayers) {
      if (!sp.playerUid) continue;
      const already = registeredUids.has(String(sp.playerUid));
      const label = `${sp.displayName || sp.email || 'Jugador'}${already ? ' (inscrito)' : ''}`;
      const opt = new Option(label, sp.playerUid);
      opt.disabled = already;
      els.mgrStorePlayerSelect.appendChild(opt);
    }
  }

  function renderRegistrations() {
    if (!els.mgrRegsTbody) return;
    els.mgrRegsTbody.textContent = '';
    const hasRegs = activeRegistrations.length > 0;
    els.mgrRegsEmpty?.classList.toggle('hidden', hasRegs);
    els.mgrRegsWrap?.classList.toggle('hidden', !hasRegs);

    const isClosed = activeTournament?.status === 'closed';

    for (const reg of activeRegistrations) {
      const tr = document.createElement('tr');
      const tdName = document.createElement('td');
      const nameDiv = document.createElement('div');
      nameDiv.className = 'prize-name';
      nameDiv.textContent = reg.displayName || 'Jugador';
      tdName.appendChild(nameDiv);
      if (reg.email || reg.isGuest) {
        const sub = document.createElement('div');
        sub.className = 'field-hint';
        sub.textContent = reg.isGuest
          ? reg.guestEmail ? `Invitado · ${reg.guestEmail}` : 'Invitado (sin cuenta)'
          : reg.email;
        tdName.appendChild(sub);
      }
      tr.appendChild(tdName);

      const tdVia = document.createElement('td');
      const viaBadge = document.createElement('span');
      viaBadge.className = 'badge badge-neutral';
      viaBadge.textContent = VIA_LABELS[reg.joinedVia] || reg.joinedVia || '—';
      tdVia.appendChild(viaBadge);
      tr.appendChild(tdVia);

      const tdSt = document.createElement('td');
      const [stText, stCls] = REG_STATUS_LABELS[reg.status] || REG_STATUS_LABELS.registered;
      const stBadge = document.createElement('span');
      stBadge.className = `badge ${stCls}`;
      stBadge.textContent = stText;
      tdSt.appendChild(stBadge);
      tr.appendChild(tdSt);

      const tdPaid = document.createElement('td');
      const paidBtn = document.createElement('button');
      paidBtn.type = 'button';
      paidBtn.className = `mac-btn mac-btn-sm ${reg.paid ? 'mac-btn-primary' : 'mac-btn-secondary'}`;
      paidBtn.textContent = reg.paid ? 'Pagado' : 'Pendiente';
      paidBtn.disabled = isClosed;
      paidBtn.addEventListener('click', async () => {
        const res = await updateTournamentRegistration(activeId, reg.participantId, {
          paid: !reg.paid,
        });
        if (!res.ok) return showToast(res.error);
        await loadActiveDetails({ includeQr: false });
      });
      tdPaid.appendChild(paidBtn);
      tr.appendChild(tdPaid);

      const tdAct = document.createElement('td');
      const wrap = document.createElement('div');
      wrap.className = 'hist-actions';

      if (reg.status !== 'dropped') {
        const ciBtn = document.createElement('button');
        ciBtn.type = 'button';
        ciBtn.className = 'mac-btn mac-btn-secondary mac-btn-sm';
        ciBtn.textContent = reg.status === 'checked_in' ? 'Quitar check-in' : 'Check-in';
        ciBtn.disabled = isClosed;
        ciBtn.addEventListener('click', async () => {
          const nextStatus = reg.status === 'checked_in' ? 'registered' : 'checked_in';
          const res = await updateTournamentRegistration(activeId, reg.participantId, {
            status: nextStatus,
          });
          if (!res.ok) return showToast(res.error);
          await loadActiveDetails({ includeQr: false });
        });
        wrap.appendChild(ciBtn);
      } else if (!isClosed) {
        const reBtn = document.createElement('button');
        reBtn.type = 'button';
        reBtn.className = 'mac-btn mac-btn-secondary mac-btn-sm';
        reBtn.textContent = 'Reactivar';
        reBtn.addEventListener('click', async () => {
          const res = await updateTournamentRegistration(activeId, reg.participantId, {
            status: 'registered',
          });
          if (!res.ok) return showToast(res.error);
          await loadActiveDetails({ includeQr: false });
        });
        wrap.appendChild(reBtn);
      }

      if (!isClosed) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn-icon';
        delBtn.textContent = '×';
        delBtn.title = `Retirar a ${reg.displayName}`;
        delBtn.setAttribute('aria-label', `Retirar a ${reg.displayName}`);
        delBtn.addEventListener('click', async () => {
          const res = await removeTournamentRegistration(activeId, reg.participantId);
          if (!res.ok) return showToast(res.error);
          showToast(res.dropped ? 'Jugador marcado como drop.' : 'Plaza liberada.');
          await loadActiveDetails({ includeQr: false });
        });
        wrap.appendChild(delBtn);
      }

      tdAct.appendChild(wrap);
      tr.appendChild(tdAct);
      els.mgrRegsTbody.appendChild(tr);
    }
  }

  async function loadActiveDetails({ includeQr = false } = {}) {
    if (!activeId) return;
    const shouldFetchQr = includeQr && activeSubtab === 'join';
    const tasks = [
      fetchTournamentById(activeId),
      fetchTournamentRegistrations(activeId),
      fetchStorePlayers(),
    ];
    if (shouldFetchQr) tasks.push(fetchTournamentQr(activeId));
    const [tRes, rRes, spRes, qrRes] = await Promise.all(tasks);

    if (tRes?.ok && tRes.item) activeTournament = tRes.item;
    if (rRes?.ok) activeRegistrations = rRes.registrations || [];
    if (spRes?.ok) storePlayers = spRes.players || [];
    if (shouldFetchQr && qrRes?.ok) activeQr = qrRes;

    renderHeaderAndQr();
    renderStorePlayersSelect();
    renderRegistrations();
    syncEditForm(activeTournament);
    renderActiveList();
  }

  async function refreshManagerView({ preferredId = '' } = {}) {
    if (preferredId) activeId = String(preferredId).trim();
    const [listRes, org] = await Promise.all([listHistory({}), fetchOrganizationProfile()]);
    tournaments = (listRes?.items || []).filter(
      (t) => t.status === 'published' || t.status === 'in_progress'
    );

    els.mgrUnlistBanner?.classList.toggle('hidden', Boolean(org?.listed && org?.slug));

    const hasItems = tournaments.length > 0;
    els.mgrEmpty?.classList.toggle('hidden', hasItems);
    els.mgrBody?.classList.toggle('hidden', !hasItems);
    if (!hasItems) {
      activeTournament = null;
      clearQrState();
      activeRegistrations = [];
      editPrizes = [];
      renderActiveList();
      renderSelector();
      return;
    }

    if (!activeId || !tournaments.some((t) => t.id === activeId)) {
      activeId = tournaments[0].id;
      clearQrState();
      if (activeSubtab !== 'manage') await setManagerSubtab('manage');
    }

    renderActiveList();
    renderSelector();
    await loadActiveDetails({ includeQr: activeSubtab === 'join' });
  }

  async function changeStatus(nextStatus) {
    if (!activeId) return;
    const res = await updateTournamentStatus(activeId, nextStatus);
    if (!res.ok) return showToast(res.error);
    if (nextStatus === 'closed' || nextStatus === 'draft') {
      clearQrState();
      await setManagerSubtab('manage');
    }
    showToast(`Estado actualizado a ${STATUS_META[nextStatus]?.label || nextStatus}.`);
    await refreshManagerView({ preferredId: activeId });
    refreshHistoryCount?.();
  }

  function startPolling() {
    stopPolling();
    pollTimer = setInterval(() => {
      if (document.hidden || !activeId) return;
      if (activeTournament && (activeTournament.status === 'published' || activeTournament.status === 'in_progress')) {
        loadActiveDetails({ includeQr: false });
      }
    }, 10_000);
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    clearQrState();
    if (activeSubtab !== 'manage') {
      activeSubtab = 'manage';
      els.mgrSubtabs?.querySelectorAll('[data-mgr-tab]').forEach((btn) => {
        const isActive = btn.dataset.mgrTab === 'manage';
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      });
      els.mgrPanelManage?.classList.remove('hidden');
      els.mgrPanelJoin?.classList.add('hidden');
    }
  }

  // Event bindings
  els.mgrSubtabs?.querySelectorAll('[data-mgr-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setManagerSubtab(btn.dataset.mgrTab);
    });
  });

  els.mgrTournamentSelect?.addEventListener('change', async () => {
    activeId = els.mgrTournamentSelect.value;
    clearQrState();
    if (activeSubtab !== 'manage') await setManagerSubtab('manage');
    renderActiveList();
    await loadActiveDetails({ includeQr: false });
  });
  els.mgrEditEntry?.addEventListener('input', renderKpis);
  els.mgrEditCapacity?.addEventListener('input', renderKpis);
  els.btnMgrAddPrize?.addEventListener('click', () => {
    const allowVouchers = isStoreActivated();
    editPrizes.push(
      allowVouchers
        ? {
            id: makeId(),
            kind: 'voucher',
            place: '1º',
            name: 'Vale tienda',
            qty: 1,
            _market: 10,
            _cost: 6,
          }
        : {
            id: makeId(),
            kind: 'sealed',
            place: '1º',
            name: 'Premio',
            qty: 1,
            _market: 10,
            _cost: 10,
          }
    );
    renderEditPrizes();
    renderKpis();
  });
  els.btnMgrEditInCreator?.addEventListener('click', () => {
    if (!activeTournament) return;
    onEditTournamentInCreator?.(activeTournament);
  });
  els.mgrEditForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activeId || !activeTournament) return;
    const entryFee = Math.max(0, Number(els.mgrEditEntry?.value) || 0);
    const capacity = Math.max(0, Math.floor(Number(els.mgrEditCapacity?.value) || 0));
    const prizes = serializeEditablePrizes(editPrizes, activeTournament?.currency || 'eur');
    const btn = els.btnMgrSaveEdits;
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Guardando…';
    }
    try {
      const res = await updateTournament(activeId, { entryFee, capacity, prizes });
      if (!res.ok) {
        showToast(res.error || 'No se pudieron guardar los cambios.');
        return;
      }
      activeTournament = res.item;
      tournaments = tournaments.map((t) => (t.id === activeId ? res.item : t));
      syncEditForm(res.item);
      renderHeaderAndQr();
      renderActiveList();
      renderSelector();
      showToast('Entrada y premios actualizados.');
      refreshHistoryCount?.();
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Guardar cambios';
      }
    }
  });
  els.btnMgrRefresh?.addEventListener('click', () => refreshManagerView({ preferredId: activeId }));
  els.btnMgrOpenOrg?.addEventListener('click', () => onOpenOrgProfile?.());
  els.btnMgrPublish?.addEventListener('click', () => changeStatus('published'));
  els.btnMgrDraft?.addEventListener('click', () => changeStatus('draft'));
  els.btnMgrStart?.addEventListener('click', () => changeStatus('in_progress'));
  els.btnMgrClose?.addEventListener('click', () => changeStatus('closed'));

  els.btnMgrCopyCode?.addEventListener('click', async () => {
    const code = activeQr?.joinCodeFormatted || activeQr?.joinCode || '';
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      showToast(`Código copiado: ${code}`);
    } catch {
      showToast(`Código: ${code}`);
    }
  });

  els.btnMgrFullscreenQr?.addEventListener('click', () => {
    if (!activeId || activeTournament?.status === 'closed') return;
    const wsId = String(getActiveWorkspaceUid?.() || '').trim();
    const url = `/qr-display.html?id=${encodeURIComponent(activeId)}${wsId ? `&org=${encodeURIComponent(wsId)}` : ''}`;
    window.open(url, '_blank', 'noopener');
  });
  els.qrFsClose?.addEventListener('click', () => els.qrFullscreenDialog?.close());
  els.qrFullscreenDialog?.addEventListener('click', (e) => {
    if (e.target === els.qrFullscreenDialog) els.qrFullscreenDialog.close();
  });

  els.btnMgrRegenQr?.addEventListener('click', async () => {
    if (!activeId) return;
    const res = await regenerateTournamentQr(activeId);
    if (!res.ok) return showToast(res.error);
    activeQr = res;
    renderHeaderAndQr();
    showToast(`Nuevo código generado: ${res.joinCodeFormatted}`);
  });

  document.querySelectorAll('[data-mgr-cmd-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const isCedh = btn.dataset.mgrCmdPreset === 'cedh';
      if (els.mgrPtsWin) els.mgrPtsWin.value = isCedh ? '5' : '3';
      if (els.mgrPtsDraw) els.mgrPtsDraw.value = '1';
      if (els.mgrPtsLoss) els.mgrPtsLoss.value = '0';
      if (els.mgrPtsBye) els.mgrPtsBye.value = isCedh ? '5' : '3';
    });
  });

  els.mgrRulesForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activeId || !activeTournament) return;
    const isCmd = String(activeTournament.format || 'commander').toLowerCase() === 'commander';
    const num = (el, fallback) => {
      const v = Number(el?.value);
      return Number.isFinite(v) && v >= 0 ? Math.min(100, v) : fallback;
    };
    const rulesPatch = isCmd
      ? {
          scoringMode: els.mgrScoringCommander?.value || 'commander_custom',
          points: {
            win: num(els.mgrPtsWin, 5),
            draw: num(els.mgrPtsDraw, 1),
            loss: num(els.mgrPtsLoss, 0),
            bye: num(els.mgrPtsBye, 5),
          },
          topCut: Number(els.mgrTopcutCommander?.value) || 0,
          roundDurationMinutes: Math.min(240, Math.max(10, Math.trunc(Number(els.mgrDurationCommander?.value) || 80))),
          requireTableConfirmation: Boolean(els.mgrRequireConfirm?.checked),
          allowSelfJoin: Boolean(els.mgrAllowSelfJoin?.checked),
          allowLateEntry: Boolean(els.mgrAllowLate?.checked),
        }
      : {
          scoringMode: els.mgrScoring1v1?.value || 'rcq_mtr',
          topCut: Number(els.mgrTopcut1v1?.value) || 0,
          roundDurationMinutes: Math.min(240, Math.max(10, Math.trunc(Number(els.mgrDuration1v1?.value) || 50))),
          requireTableConfirmation: Boolean(els.mgrRequireConfirm?.checked),
          allowSelfJoin: Boolean(els.mgrAllowSelfJoin?.checked),
          allowLateEntry: Boolean(els.mgrAllowLate?.checked),
        };
    const visPatch = {
      showRegisteredCount: Boolean(els.mgrVisCount?.checked),
      showAttendeesList: Boolean(els.mgrVisAttendees?.checked),
      showStandings: Boolean(els.mgrVisStandings?.checked),
    };
    const [rRes, vRes] = await Promise.all([
      updateTournamentRules(activeId, rulesPatch),
      updateTournamentVisibility(activeId, visPatch),
    ]);
    if (!rRes.ok) return showToast(rRes.error);
    if (!vRes.ok) return showToast(vRes.error);
    activeTournament = vRes.item || rRes.item;
    renderHeaderAndQr();
    showToast('Reglas y visibilidad actualizadas.');
  });

  els.btnMgrAddKnown?.addEventListener('click', async () => {
    const uid = els.mgrStorePlayerSelect?.value || '';
    if (!activeId || !uid) return;
    const res = await addTournamentRegistration(activeId, { playerUid: uid });
    if (!res.ok) return showToast(res.error);
    showToast(res.alreadyJoined ? 'El jugador ya estaba inscrito.' : 'Jugador añadido desde la tienda.');
    await loadActiveDetails({ includeQr: false });
  });

  els.mgrAddPlayerForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activeId) return;
    const displayName = els.mgrAddName?.value.trim() || '';
    const email = els.mgrAddEmail?.value.trim() || '';
    if (!displayName && !email) {
      els.mgrAddName?.focus();
      showToast('Introduce un nombre o correo electrónico.');
      return;
    }
    const res = await addTournamentRegistration(activeId, {
      displayName,
      email,
      paid: Boolean(els.mgrAddPaid?.checked),
      checkedIn: Boolean(els.mgrAddCheckin?.checked),
    });
    if (!res.ok) return showToast(res.error);
    if (els.mgrAddName) els.mgrAddName.value = '';
    if (els.mgrAddEmail) els.mgrAddEmail.value = '';
    if (els.mgrAddPaid) els.mgrAddPaid.checked = false;
    if (els.mgrAddCheckin) els.mgrAddCheckin.checked = false;
    showToast(res.alreadyJoined ? 'El jugador ya estaba inscrito.' : 'Jugador inscrito.');
    await loadActiveDetails({ includeQr: false });
  });

  return {
    setActiveTournamentId,
    refreshManagerView,
    startPolling,
    stopPolling,
    clearQrState,
  };
}
