import { formatMoney, getPlaceMultiplier } from '../calc.mjs';
import { $ } from './dom.js';

export function createSummaryAndVsimController({
  els,
  getState,
  isUserAuthenticated,
  canUseStoreVouchers = () => true,
  getVsimCollapsed,
  getTiersSectionCollapsed,
  getCreditAutoApplied,
  getVsimCustomShares,
  computeCreditEquilibrium,
  setLastProfitAdvice,
  setLastVoucherSim,
  render,
}) {
  function renderSummary(result) {
    const state = getState();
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

  function renderProfitAdvice(result) {
    const adv = result.profitAdvice;
    setLastProfitAdvice(adv);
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
    const state = getState();
    const vsimCollapsed = getVsimCollapsed();
    const tiersSectionCollapsed = getTiersSectionCollapsed();
    const creditAutoApplied = getCreditAutoApplied();
    const vsimCustomShares = getVsimCustomShares();

    els.prizePanelsBody?.classList.toggle('hidden', tiersSectionCollapsed);
    const panelsSection = $('prize-panels-section');
    panelsSection?.classList.toggle('is-collapsed', tiersSectionCollapsed);
    els.btnToggleTiersSection?.setAttribute('aria-expanded', tiersSectionCollapsed ? 'false' : 'true');

    if (!canUseStoreVouchers()) {
      els.voucherSimCard.classList.add('hidden');
      return;
    }

    els.voucherSimCard.classList.remove('hidden');

    els.vsimBody?.classList.toggle('hidden', vsimCollapsed);
    els.voucherSimCard.classList.toggle('is-collapsed', vsimCollapsed);
    els.btnToggleVsim?.setAttribute('aria-expanded', vsimCollapsed ? 'false' : 'true');

    const { eq } = computeCreditEquilibrium(result.entryFee);
    const sim = eq.sim;
    const storeMarginPct = eq.storeMarginPct;
    setLastVoucherSim({ sim, storeMarginPct, eq });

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

  return {
    renderSummary,
    renderProfitAdvice,
    renderVoucherSimulator,
  };
}
