import {
  calcCedhDistribution,
  calcSwiss1v1Distribution,
  formatMoney,
} from '../calc.mjs';
import { parseNumInput } from './constants.js';

export function createSimulatorController({
  els,
  getCurrency,
  currencySymbol,
  getSimMode,
}) {
  function syncSimulatorModeUI() {
    const simMode = getSimMode();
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
    const cur = getCurrency();
    const is1v1 = getSimMode() === '1v1';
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

  return {
    syncSimulatorModeUI,
    renderCedhSimulator,
  };
}
