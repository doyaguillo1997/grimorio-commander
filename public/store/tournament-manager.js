const STATUS_META = {
  draft: { label: 'Borrador', cls: 'badge-neutral' },
  published: { label: 'Publicado', cls: 'badge-scryfall' },
  in_progress: { label: 'En curso', cls: 'badge-pos' },
  closed: { label: 'Cerrado', cls: 'badge-neutral' },
};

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
  updateTournamentStatus,
  updateTournamentRules,
  updateTournamentVisibility,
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
  let pollTimer = null;

  function setActiveTournamentId(id) {
    activeId = String(id || '').trim();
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

    els.btnMgrPublish?.classList.toggle('hidden', t.status !== 'draft');
    els.btnMgrDraft?.classList.toggle('hidden', t.status !== 'published');
    els.btnMgrStart?.classList.toggle('hidden', t.status !== 'published' && t.status !== 'draft');
    els.btnMgrClose?.classList.toggle('hidden', t.status === 'closed');
    if (els.btnMgrRegenQr) els.btnMgrRegenQr.disabled = t.status === 'closed';

    if (els.mgrEventTitle) els.mgrEventTitle.textContent = t.name || 'Jugadores inscritos';
    if (els.mgrEventMeta) {
      const capLabel = Number(t.capacity) > 0 ? `Aforo: ${t.capacity}` : 'Sin límite de plazas';
      els.mgrEventMeta.textContent = `${String(t.format || 'commander').toUpperCase()} · ${t.playedAt || ''} · ${capLabel}`;
    }

    if (activeQr?.qrSvg) {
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

  async function loadActiveDetails({ includeQr = true } = {}) {
    if (!activeId) return;
    const tasks = [
      fetchTournamentById(activeId),
      fetchTournamentRegistrations(activeId),
      fetchStorePlayers(),
    ];
    if (includeQr) tasks.push(fetchTournamentQr(activeId));
    const [tRes, rRes, spRes, qrRes] = await Promise.all(tasks);

    if (tRes?.ok && tRes.item) activeTournament = tRes.item;
    if (rRes?.ok) activeRegistrations = rRes.registrations || [];
    if (spRes?.ok) storePlayers = spRes.players || [];
    if (includeQr && qrRes?.ok) activeQr = qrRes;

    renderHeaderAndQr();
    renderStorePlayersSelect();
    renderRegistrations();
  }

  async function refreshManagerView({ preferredId = '' } = {}) {
    if (preferredId) activeId = String(preferredId).trim();
    const [listRes, org] = await Promise.all([listHistory({}), fetchOrganizationProfile()]);
    tournaments = listRes?.items || [];

    els.mgrUnlistBanner?.classList.toggle('hidden', Boolean(org?.listed && org?.slug));

    const hasItems = tournaments.length > 0;
    els.mgrEmpty?.classList.toggle('hidden', hasItems);
    els.mgrBody?.classList.toggle('hidden', !hasItems);
    if (!hasItems) {
      activeTournament = null;
      activeQr = null;
      activeRegistrations = [];
      renderSelector();
      return;
    }

    if (!activeId || !tournaments.some((t) => t.id === activeId)) {
      const preferred = tournaments.find((t) => t.status === 'published' || t.status === 'in_progress');
      activeId = (preferred || tournaments[0]).id;
    }

    renderSelector();
    await loadActiveDetails({ includeQr: true });
  }

  async function changeStatus(nextStatus) {
    if (!activeId) return;
    const res = await updateTournamentStatus(activeId, nextStatus);
    if (!res.ok) return showToast(res.error);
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
  }

  // Event bindings
  els.mgrTournamentSelect?.addEventListener('change', async () => {
    activeId = els.mgrTournamentSelect.value;
    await loadActiveDetails({ includeQr: true });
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
    if (!els.qrFullscreenDialog || !activeQr?.qrSvg) return;
    if (els.qrFsTitle) els.qrFsTitle.textContent = activeTournament?.name || 'Únete al torneo';
    if (els.qrFsMeta) {
      els.qrFsMeta.textContent = `${String(activeTournament?.format || '').toUpperCase()} · ${activeTournament?.playedAt || ''}`;
    }
    if (els.qrFsCode) els.qrFsCode.textContent = activeQr.joinCodeFormatted || activeQr.joinCode;
    renderSafeSvg(els.qrFsSvg, activeQr.qrSvg);
    if (typeof els.qrFullscreenDialog.showModal === 'function') {
      els.qrFullscreenDialog.showModal();
    }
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
  };
}
