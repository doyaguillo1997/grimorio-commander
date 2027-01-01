import { formatMoney } from '../calc.mjs';
import {
  renderFormatRanking,
  renderPrizeMixChart,
  renderTimelineChart,
} from '../charts.js';
import { sfIcon } from './constants.js';

export function createInsightsController({
  els,
  getCurrency,
  fetchInsightsData,
}) {
  async function refreshInsightsView() {
    const currency = getCurrency();
    const fmtVal = els.insFormat?.value || 'all';
    const res = await fetchInsightsData({
      currency,
      format: fmtVal !== 'all' ? fmtVal : undefined,
      eventType: els.insEventType.value,
      from: els.insFrom.value,
      to: els.insTo.value,
    });

    const { insights } = res;

    if (insights.excludedOtherCurrency > 0) {
      const otherCur = currency === 'eur' ? 'USD' : 'EUR';
      els.insightsCurrencyWarn.textContent = `Se excluyeron ${insights.excludedOtherCurrency} torneo(s) en ${otherCur} al calcular las métricas en ${currency.toUpperCase()}.`;
      els.insightsCurrencyWarn.classList.remove('hidden');
    } else {
      els.insightsCurrencyWarn.classList.add('hidden');
    }

    const t = insights.totals || {};
    const hasData = (t.tournamentCount || 0) > 0;
    els.insightsEmpty.classList.toggle('hidden', hasData);
    els.insightsBody.classList.toggle('hidden', !hasData);
    if (!hasData) return;

    const cur = insights.currency || currency;

    els.insKpiProfit.textContent = formatMoney(t.totalNetProfit || 0, cur);
    els.insKpiProfit.classList.toggle('positive', (t.totalNetProfit || 0) > 0);
    els.insKpiProfit.classList.toggle('negative', (t.totalNetProfit || 0) < 0);
    els.insKpiProfitMeta.textContent = `Media: ${formatMoney(t.avgProfitPerTournament || 0, cur)} / torneo`;

    els.insKpiPlayers.textContent = `${t.totalPlayers || 0} jug.`;
    const attDelta = Number(t.avgAttendanceDelta || 0);
    els.insKpiPlayersMeta.textContent = `Media: ${(t.avgPlayers || 0).toFixed(1)} · Δ ${
      attDelta > 0 ? '+' : ''
    }${attDelta.toFixed(1)} vs plan`;

    els.insKpiPerPlayer.textContent = formatMoney(t.avgProfitPerPlayer || 0, cur);
    els.insKpiPerPlayerMeta.textContent = `${t.tournamentCount} ${
      t.tournamentCount === 1 ? 'torneo analizado' : 'torneos analizados'
    }`;

    els.insKpiSavings.textContent = formatMoney(t.totalSavings || 0, cur);
    els.insKpiSavingsMeta.textContent = `Apalancamiento medio: ${(t.overallLeverageRatio || 1).toFixed(2)}x`;

    els.insKpiStock.textContent = `${formatMoney(
      t.totalDeadStockLiquidatedCost || 0,
      cur
    )} / ${formatMoney(t.totalDeadStockLiquidatedMarket || 0, cur)}`;
    els.insKpiStockMeta.textContent = `Vales reinvertidos: ${formatMoney(
      t.totalVoucherReinvestedMarket || 0,
      cur
    )} PVP`;

    els.insKpiFeelgood.textContent = `${(t.avgFeelGoodPct || 0).toFixed(0)}%`;
    els.insKpiFeelgoodMeta.textContent = `RTP percibido medio: ${(t.avgPlayerReturnPct || 0).toFixed(1)}%`;

    renderTimelineChart(els.insightsTimelineChart, insights.timeline || [], cur);
    renderFormatRanking(els.insightsFormatRanking, insights.byFormat || [], cur);
    renderPrizeMixChart(els.insightsPrizeMix, insights.prizeMix || {}, cur);

    if (els.insightsTierImpact) {
      const ti = insights.tierImpact || {};
      if ((ti.withTiersCount || 0) === 0) {
        els.insightsTierImpact.textContent =
          'Sin torneos con tramos todavía. Añade tramos de premios en el creador para medir si atraen más inscritos.';
      } else {
        const liftTxt =
          ti.liftPlayers !== null && ti.liftPlayers !== undefined
            ? ` · Diferencia: ${ti.liftPlayers > 0 ? '+' : ''}${ti.liftPlayers} jug./torneo vs sin tramos (${ti.avgPlayersWithoutTiers} jug. en ${ti.withoutTiersCount})`
            : '';
        els.insightsTierImpact.textContent =
          `Con tramos (${ti.withTiersCount}): ${ti.avgPlayersWithTiers} jug. de media · ${ti.reachedTierCount}/${ti.withTiersCount} alcanzaron un tramo superior${liftTxt}`;
      }
    }

    els.insightsRecommendations.textContent = '';
    const recs = Array.isArray(insights.recommendations) ? insights.recommendations : [];
    if (recs.length === 0) {
      const li = document.createElement('li');
      li.textContent = 'Todo en orden: tus métricas están equilibradas.';
      els.insightsRecommendations.appendChild(li);
    } else {
      for (const rec of recs) {
        const li = document.createElement('li');
        const isWarn = rec.includes('Alerta') || rec.includes('debajo');
        const icon = document.createElement('span');
        icon.className = `rec-icon${isWarn ? ' is-warn' : ''}`;
        icon.innerHTML = sfIcon(isWarn ? 'alert' : 'bulb');
        const txt = document.createElement('span');
        txt.textContent = rec;
        li.append(icon, txt);
        els.insightsRecommendations.appendChild(li);
      }
    }
  }

  return { refreshInsightsView };
}
