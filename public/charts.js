import { calcBreakEvenSeries, calcCostAtPlayers, formatMoney } from './calc.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';

function el(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  }
  if (text !== null) node.textContent = text;
  return node;
}

function niceStep(range, targetTicks = 5) {
  if (range <= 0) return 1;
  const rough = range / targetTicks;
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  if (norm <= 1) return mag;
  if (norm <= 2) return 2 * mag;
  if (norm <= 2.5) return 2.5 * mag;
  if (norm <= 5) return 5 * mag;
  return 10 * mag;
}

function formatMoneyCompact(amount, currency = 'eur') {
  const sym = currency === 'usd' ? '$' : '€';
  const v = Number.isFinite(amount) ? amount : 0;
  if (Math.abs(v) >= 1000) {
    return `${(v / 1000).toLocaleString('es-ES', { maximumFractionDigits: 1 })}k ${sym}`;
  }
  return `${Math.round(v).toLocaleString('es-ES')} ${sym}`;
}

function formatPlaceRange(from, to, isZero) {
  const base = from === to ? `${from}º` : `${from}º–${to}º`;
  return isZero ? `${base} (sin premio)` : base;
}

export function renderBreakEvenChart(
  container,
  {
    totalCost = 0,
    prizeTotal = 0,
    extraCosts = 0,
    entryFee = 0,
    players = 0,
    breakEvenPlayers = null,
    currency = 'eur',
    prizeItems = [],
    tierCutoffs = [],
    limitedMaterialPerPlayer = 0,
    onSelectPoint = null,
    onPreviewSlope = null,
    onCommitSlope = null,
  } = {}
) {
  container.textContent = '';

  const hasTiers = Array.isArray(tierCutoffs) && tierCutoffs.length > 0;
  const maxCutoff = hasTiers ? Math.max(...tierCutoffs) : 0;
  const matPerPlayer = Math.max(0, Number(limitedMaterialPerPlayer) || 0);
  const hasVariableCost = matPerPlayer > 0;
  const costAt = (n) =>
    (Array.isArray(prizeItems) && prizeItems.length > 0) || hasVariableCost
      ? calcCostAtPlayers(prizeItems, extraCosts, n, matPerPlayer)
      : totalCost;

  const maxPlayers = Math.min(
    256,
    Math.max(16, Math.ceil((Math.max(players, breakEvenPlayers || 0, maxCutoff) * 1.3) / 8) * 8)
  );

  const delta = entryFee > 0 ? Math.max(1, Math.round(entryFee * 0.2)) : 0;
  const rawFees =
    entryFee > 0 ? [entryFee - delta, entryFee, entryFee + delta].filter((f) => f > 0) : [];
  // Deduplicate keeping order
  const fees = [];
  for (const f of rawFees) {
    if (!fees.some((x) => Math.abs(x - f) < 0.005)) fees.push(Math.round(f * 100) / 100);
  }

  const series = calcBreakEvenSeries({ totalCost, entryFees: fees, maxPlayers });
  const currentSeries =
    series.find((s) => Math.abs(s.fee - entryFee) < 0.005) ||
    calcBreakEvenSeries({ totalCost, entryFees: [entryFee], maxPlayers })[0];

  const maxRev = Math.max(
    totalCost * 1.25,
    costAt(maxPlayers) * 1.2,
    ...series.map((s) => s.fee * maxPlayers),
    currentSeries ? currentSeries.fee * maxPlayers : 0,
    10
  );
  const yStep = niceStep(maxRev, 4);
  const yMax = Math.ceil(maxRev / yStep) * yStep;

  const W = 640;
  const H = 286;
  const M = { left: 60, right: 22, top: 24, bottom: 42 };
  const plotW = W - M.left - M.right;
  const plotH = H - M.top - M.bottom;

  const xOf = (n) => M.left + (maxPlayers > 0 ? (n / maxPlayers) * plotW : 0);
  const yOf = (v) => M.top + plotH - (yMax > 0 ? (Math.max(0, Math.min(yMax, v)) / yMax) * plotH : 0);

  const wrap = document.createElement('div');
  wrap.className = 'chart-wrap';

  const summaryParts = [
    `Gráfica de punto de equilibrio hasta ${maxPlayers} jugadores.`,
    `Coste total ${formatMoney(totalCost, currency)}.`,
    `Entrada actual ${formatMoney(entryFee, currency)}.`,
    breakEvenPlayers === null
      ? 'Sin punto de equilibrio con entrada cero.'
      : `Equilibrio en ${breakEvenPlayers} jugadores.`,
  ];

  const svg = el('svg', {
    viewBox: `0 0 ${W} ${H}`,
    class: 'breakeven-svg',
    role: 'img',
    'aria-label': summaryParts.join(' '),
  });

  // Grid & Y ticks
  for (let yVal = 0; yVal <= yMax + 1e-6; yVal += yStep) {
    const yy = yOf(yVal);
    svg.appendChild(
      el('line', {
        x1: M.left,
        x2: W - M.right,
        y1: yy,
        y2: yy,
        class: 'chart-grid-line',
      })
    );
    svg.appendChild(
      el(
        'text',
        {
          x: M.left - 8,
          y: yy + 3.5,
          class: 'chart-tick chart-tick-y',
          'text-anchor': 'end',
        },
        formatMoneyCompact(yVal, currency)
      )
    );
  }

  // Piecewise shaded regions obeying prevalence: Red (Loss) > Yellow (Cost) > Green (Profit)
  // For every x on [0, maxPlayers]:
  //   - Below dashed cost line C(x) is Cost (Yellow) unless revenue R(x) < C(x), where [R(x), C(x)] is Loss (Red).
  //   - Above dashed cost line C(x) and below revenue line R(x) is Profit (Green).
  const costSegments = [];
  if (hasTiers || hasVariableCost) {
    let prev = costAt(0);
    for (let n = 0; n < maxPlayers; n += 1) {
      const c0 = prev;
      const c1 = costAt(n + 1);
      costSegments.push({ x0: n, x1: n + 1, cost0: c0, cost1: c1 });
      prev = c1;
    }
  } else {
    costSegments.push({ x0: 0, x1: maxPlayers, cost0: totalCost, cost1: totalCost });
  }

  const areaLayer = el('g', { class: 'chart-shaded-layer' });
  svg.appendChild(areaLayer);

  const yZero = yOf(0);
  const drawShadedRegions = (fee) => {
    while (areaLayer.firstChild) areaLayer.removeChild(areaLayer.firstChild);

    const profitPolys = [];
    const costPolys = [];
    const lossPolys = [];

    const polyStr = (pairs) =>
      pairs.map(([px, py]) => `${xOf(px).toFixed(1)},${yOf(py).toFixed(1)}`).join(' ');

    for (const seg of costSegments) {
      const { x0, x1, cost0, cost1 } = seg;
      if (x1 <= x0) continue;
      const slopeC = (cost1 - cost0) / (x1 - x0);
      const cAt = (x) => cost0 + slopeC * (x - x0);

      // Split segment where fee * x === cAt(x)
      const cuts = [x0];
      const denom = fee - slopeC;
      if (Math.abs(denom) > 1e-6) {
        const xCross = (cost0 - slopeC * x0) / denom;
        if (xCross > x0 + 1e-6 && xCross < x1 - 1e-6) cuts.push(xCross);
      }
      cuts.push(x1);

      for (let i = 0; i < cuts.length - 1; i += 1) {
        const a = cuts[i];
        const b = cuts[i + 1];
        const midX = (a + b) / 2;
        const rA = fee * a;
        const rB = fee * b;
        const rMid = fee * midX;
        const cA = cAt(a);
        const cB = cAt(b);
        const cMid = cAt(midX);

        if (cMid <= 0) {
          if (rMid > 0) {
            profitPolys.push(polyStr([[a, 0], [a, rA], [b, rB], [b, 0]]));
          }
        } else if (fee <= 0) {
          lossPolys.push(polyStr([[a, 0], [a, cA], [b, cB], [b, 0]]));
        } else if (rMid < cMid) {
          if (rA > 0 || rB > 0) {
            costPolys.push(polyStr([[a, 0], [a, rA], [b, rB], [b, 0]]));
          }
          lossPolys.push(polyStr([[a, rA], [a, cA], [b, cB], [b, rB]]));
        } else {
          costPolys.push(polyStr([[a, 0], [a, cA], [b, cB], [b, 0]]));
          profitPolys.push(polyStr([[a, cA], [a, rA], [b, rB], [b, cB]]));
        }
      }
    }

    // Paint order reinforces prevalence: Green (bottom) -> Yellow (middle) -> Red (top)
    for (const pts of profitPolys) areaLayer.appendChild(el('polygon', { points: pts, class: 'chart-area-profit' }));
    for (const pts of costPolys) areaLayer.appendChild(el('polygon', { points: pts, class: 'chart-area-cost' }));
    for (const pts of lossPolys) areaLayer.appendChild(el('polygon', { points: pts, class: 'chart-area-loss' }));
  };

  drawShadedRegions(entryFee);
  const yTotal = yOf(totalCost);

  // Total cost line (stepped/sloped when tier cutoffs or limited material costs exist)
  if (hasTiers || hasVariableCost) {
    let dCost = `M${xOf(0).toFixed(1)},${yOf(costAt(0)).toFixed(1)}`;
    for (let n = 1; n <= maxPlayers; n += 1) {
      dCost += ` L${xOf(n).toFixed(1)},${yOf(costAt(n)).toFixed(1)}`;
    }
    svg.appendChild(el('path', { d: dCost, fill: 'none', class: 'chart-line-cost' }));

    if (hasTiers) {
      for (const c of tierCutoffs) {
        if (c > 0 && c <= maxPlayers) {
          const cx = xOf(c);
          const cy = yOf(costAt(c));
          svg.appendChild(
            el('line', {
              x1: cx,
              x2: cx,
              y1: M.top,
              y2: yZero,
              class: 'chart-tier-line',
            })
          );
          svg.appendChild(
            el('text', { x: cx + 3, y: Math.max(M.top + 10, cy - 4), class: 'chart-tier-label' }, `+${c}j`)
          );
        }
      }
    }
  } else {
    svg.appendChild(
      el('line', {
        x1: M.left,
        x2: W - M.right,
        y1: yTotal,
        y2: yTotal,
        class: 'chart-line-cost',
      })
    );
  }
  svg.appendChild(
    el(
      'text',
      {
        x: W - M.right - 4,
        y: Math.max(M.top + 10, yTotal - 5),
        class: 'chart-cost-label',
        'text-anchor': 'end',
      },
      `Coste ${formatMoneyCompact(totalCost, currency)}`
    )
  );

  // X ticks
  const xStep = Math.max(1, niceStep(maxPlayers, 6));
  for (let n = 0; n <= maxPlayers; n += xStep) {
    const xx = xOf(n);
    svg.appendChild(
      el(
        'text',
        {
          x: xx,
          y: H - 20,
          class: 'chart-tick',
          'text-anchor': 'middle',
        },
        String(Math.round(n))
      )
    );
  }
  svg.appendChild(
    el(
      'text',
      {
        x: M.left + plotW / 2,
        y: H - 5,
        class: 'chart-axis-title',
        'text-anchor': 'middle',
      },
      'Participantes'
    )
  );

  // Revenue lines (draw alternatives first so current sits on top)
  const ordered = [...series].sort((a, b) => {
    const aCur = Math.abs(a.fee - entryFee) < 0.005 ? 1 : 0;
    const bCur = Math.abs(b.fee - entryFee) < 0.005 ? 1 : 0;
    return aCur - bCur;
  });

  let currentRevPath = null;
  let currentBeDot = null;
  let currentBeLabel = null;
  let currentPlayerDot = null;
  let currentRevHit = null;
  let slopeHandle = null;
  const handleX = players > 0 ? Math.min(players, maxPlayers) : Math.max(4, Math.round(maxPlayers / 2));

  for (const s of ordered) {
    const isCurrent = Math.abs(s.fee - entryFee) < 0.005;
    const d = s.points
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${xOf(p.players).toFixed(1)},${yOf(p.revenue).toFixed(1)}`)
      .join(' ');
    const revPath = el('path', {
      d,
      fill: 'none',
      class: isCurrent ? 'chart-line-rev-current' : 'chart-line-rev-alt',
    });
    svg.appendChild(revPath);
    if (isCurrent) currentRevPath = revPath;

    // Break-even dot & label
    if (s.breakEven !== null && s.breakEven >= 0 && s.breakEven <= maxPlayers) {
      const bx = xOf(s.breakEven);
      const by = yOf(Math.min(yMax, s.fee * s.breakEven));
      const dot = el('circle', {
        cx: bx,
        cy: by,
        r: isCurrent ? 5 : 3.5,
        class: isCurrent ? 'chart-dot-current' : 'chart-dot-alt',
      });
      svg.appendChild(dot);
      if (isCurrent) {
        currentBeDot = dot;
        const nearLeft = bx < M.left + 32;
        const anchor = bx > W - 90 ? 'end' : 'start';
        const dx = anchor === 'end' ? -8 : nearLeft ? 10 : 8;
        const labelY = nearLeft
          ? Math.min(yZero - 12, Math.max(M.top + 12, by - 12))
          : Math.max(M.top + 12, by - 9);
        const lbl = el(
          'text',
          {
            x: bx + dx,
            y: labelY,
            class: 'chart-be-label',
            'text-anchor': anchor,
          },
          `${s.breakEven} jug.`
        );
        svg.appendChild(lbl);
        currentBeLabel = lbl;
      }
    }
  }

  // Current players vertical dashed marker
  if (players >= 0 && players <= maxPlayers) {
    const px = xOf(players);
    const py = yOf(Math.min(yMax, entryFee * players));
    svg.appendChild(
      el('line', {
        x1: px,
        x2: px,
        y1: M.top,
        y2: yZero,
        class: 'chart-line-players',
      })
    );
    currentPlayerDot = el('circle', {
      cx: px,
      cy: py,
      r: 4.5,
      class: 'chart-dot-players',
    });
    svg.appendChild(currentPlayerDot);
  }

  // Tooltip element
  const tooltip = document.createElement('div');
  tooltip.className = 'chart-tooltip hidden';
  tooltip.setAttribute('aria-hidden', 'true');

  // Hover crosshair guides & ghost dot
  const hoverLine = el('line', {
    x1: 0,
    x2: 0,
    y1: M.top,
    y2: yZero,
    class: 'chart-hover-line hidden',
  });
  const hoverLineH = el('line', {
    x1: M.left,
    x2: W - M.right,
    y1: 0,
    y2: 0,
    class: 'chart-hover-line hidden',
  });
  const hoverDot = el('circle', {
    cx: 0,
    cy: 0,
    r: 4.5,
    class: 'chart-ghost-dot hidden',
  });
  svg.append(hoverLine, hoverLineH, hoverDot);

  // Single interactive hit area across the plot (X = players, Y = target revenue / profit)
  const hitArea = el('rect', {
    x: M.left,
    y: M.top,
    width: plotW,
    height: plotH,
    fill: 'transparent',
    class: 'chart-hit-area',
  });

  const clientToPlot = (evt) => {
    const ctm = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
    if (ctm && typeof svg.createSVGPoint === 'function') {
      const pt = svg.createSVGPoint();
      pt.x = evt.clientX;
      pt.y = evt.clientY;
      const loc = pt.matrixTransform(ctm.inverse());
      return { x: loc.x, y: loc.y };
    }
    const r = svg.getBoundingClientRect();
    return {
      x: ((evt.clientX - r.left) / (r.width || 1)) * W,
      y: ((evt.clientY - r.top) / (r.height || 1)) * H,
    };
  };

  const pointFromEvent = (evt) => {
    const p = clientToPlot(evt);
    const nRaw = Math.round(((p.x - M.left) / plotW) * maxPlayers);
    const n = Math.max(1, Math.min(maxPlayers, nRaw));
    const revenue = Math.max(0, Math.min(yMax, ((yZero - p.y) / plotH) * yMax));
    const cx = xOf(n);
    const cy = Math.max(M.top, Math.min(yZero, p.y));
    return { n, revenue, cx, cy };
  };

  let isDraggingSlope = false;
  let dragGrabX = handleX;
  let liveFee = entryFee;

  hitArea.addEventListener('pointermove', (evt) => {
    if (isDraggingSlope) return;
    const { n, revenue, cx, cy } = pointFromEvent(evt);
    const prof = revenue - costAt(n);
    hoverLine.setAttribute('x1', String(cx));
    hoverLine.setAttribute('x2', String(cx));
    hoverLineH.setAttribute('y1', String(cy));
    hoverLineH.setAttribute('y2', String(cy));
    hoverDot.setAttribute('cx', String(cx));
    hoverDot.setAttribute('cy', String(cy));
    hoverLine.classList.remove('hidden');
    hoverLineH.classList.remove('hidden');
    hoverDot.classList.remove('hidden');

    tooltip.textContent = `${n} jug. · Ingresos ${formatMoney(revenue, currency)} · Beneficio ${formatMoney(
      prof,
      currency
    )} · clic para fijar`;
    const pctX = (cx / W) * 100;
    tooltip.style.left = `${Math.min(78, Math.max(22, pctX))}%`;
    tooltip.classList.remove('hidden');
    tooltip.classList.toggle('is-neg', prof < 0);
  });

  hitArea.addEventListener('click', (evt) => {
    if (isDraggingSlope || typeof onSelectPoint !== 'function') return;
    const { n, revenue } = pointFromEvent(evt);
    onSelectPoint({ players: n, revenue });
  });

  hitArea.addEventListener('pointerleave', () => {
    if (isDraggingSlope) return;
    hoverLine.classList.add('hidden');
    hoverLineH.classList.add('hidden');
    hoverDot.classList.add('hidden');
    tooltip.classList.add('hidden');
  });

  svg.appendChild(hitArea);

  // Draggable revenue line hit target + slope handle (renders on top of hitArea)
  if (currentRevPath) {
    currentRevHit = el('path', {
      d: currentRevPath.getAttribute('d') || '',
      fill: 'none',
      class: 'chart-line-rev-hit',
    });
    slopeHandle = el('circle', {
      cx: xOf(handleX),
      cy: yOf(Math.min(yMax, entryFee * handleX)),
      r: 7.5,
      class: 'chart-slope-handle',
    });

    const applyLiveSlope = (newFee) => {
      const clampedFee = Math.max(0, newFee);
      liveFee = clampedFee;
      const pts = [];
      for (let n = 0; n <= maxPlayers; n += 1) {
        pts.push(`${n === 0 ? 'M' : 'L'}${xOf(n).toFixed(1)},${yOf(Math.min(yMax, clampedFee * n)).toFixed(1)}`);
      }
      const d = pts.join(' ');
      currentRevPath.setAttribute('d', d);
      currentRevHit.setAttribute('d', d);
      drawShadedRegions(clampedFee);

      const hy = yOf(Math.min(yMax, clampedFee * handleX));
      slopeHandle.setAttribute('cy', String(hy));
      if (currentPlayerDot) currentPlayerDot.setAttribute('cy', String(hy));

      const dragBaseCost = hasVariableCost ? Math.max(0, totalCost - matPerPlayer * players) : totalCost;
      const be = hasVariableCost
        ? dragBaseCost <= 0 && clampedFee - matPerPlayer >= -1e-9
          ? 0
          : clampedFee - matPerPlayer > 1e-9
            ? Math.ceil(dragBaseCost / (clampedFee - matPerPlayer) - 1e-9)
            : null
        : totalCost <= 0
          ? 0
          : clampedFee > 0
            ? Math.ceil(totalCost / clampedFee - 1e-9)
            : null;
      if (currentBeDot && be !== null && be >= 0 && be <= maxPlayers) {
        currentBeDot.setAttribute('cx', String(xOf(be)));
        currentBeDot.setAttribute('cy', String(yOf(Math.min(yMax, clampedFee * be))));
      }
      if (currentBeLabel) {
        currentBeLabel.textContent = be === null ? '—' : `${be} jug.`;
        if (be !== null && be >= 0 && be <= maxPlayers) {
          const bx = xOf(be);
          const nearLeft = bx < M.left + 32;
          const anchor = bx > W - 90 ? 'end' : 'start';
          currentBeLabel.setAttribute('x', String(bx + (anchor === 'end' ? -8 : nearLeft ? 10 : 8)));
          currentBeLabel.setAttribute('y', String(Math.max(M.top + 12, yOf(Math.min(yMax, clampedFee * be)) - 9)));
          currentBeLabel.setAttribute('text-anchor', anchor);
        }
      }

      const prof = clampedFee * players - costAt(players);
      tooltip.textContent = `Entrada ${formatMoney(clampedFee, currency)} · Beneficio ${formatMoney(
        prof,
        currency
      )} · Equilibrio ${be === null ? '—' : `${be} jug.`}`;
      tooltip.style.left = `${Math.min(78, Math.max(22, (xOf(handleX) / W) * 100))}%`;
      tooltip.classList.remove('hidden');
      tooltip.classList.toggle('is-neg', prof < 0);
    };

    const startDrag = (evt) => {
      evt.preventDefault();
      evt.stopPropagation();
      isDraggingSlope = true;
      const p = clientToPlot(evt);
      dragGrabX =
        evt.currentTarget === slopeHandle
          ? handleX
          : Math.max(1, ((p.x - M.left) / plotW) * maxPlayers);
      slopeHandle.classList.add('is-dragging');
      if (typeof evt.currentTarget.setPointerCapture === 'function') {
        try {
          evt.currentTarget.setPointerCapture(evt.pointerId);
        } catch {
          // Ignore synthetic pointer events without active pointerId
        }
      }
      hoverLine.classList.add('hidden');
      hoverLineH.classList.add('hidden');
      hoverDot.classList.add('hidden');
    };

    const moveDrag = (evt) => {
      if (!isDraggingSlope) return;
      evt.preventDefault();
      evt.stopPropagation();
      const p = clientToPlot(evt);
      const revAtGrab = Math.max(0, Math.min(yMax * 1.5, ((yZero - p.y) / plotH) * yMax));
      const newFee = revAtGrab / dragGrabX;
      applyLiveSlope(newFee);
      if (typeof onPreviewSlope === 'function') {
        onPreviewSlope({ entryFee: liveFee, revenueAtPlayers: liveFee * Math.max(1, players) });
      }
    };

    const endDrag = (evt) => {
      if (!isDraggingSlope) return;
      evt.stopPropagation();
      isDraggingSlope = false;
      slopeHandle.classList.remove('is-dragging');
      if (typeof onCommitSlope === 'function') {
        onCommitSlope({ entryFee: liveFee, revenueAtPlayers: liveFee * Math.max(1, players) });
      }
    };

    [currentRevHit, slopeHandle].forEach((node) => {
      node.addEventListener('pointerdown', startDrag);
      node.addEventListener('pointermove', moveDrag);
      node.addEventListener('pointerup', endDrag);
      node.addEventListener('pointercancel', endDrag);
      node.addEventListener('click', (evt) => evt.stopPropagation());
    });

    svg.append(currentRevHit, slopeHandle);
  }

  wrap.addEventListener('pointerleave', () => {
    if (isDraggingSlope) return;
    hoverLine.classList.add('hidden');
    hoverLineH.classList.add('hidden');
    hoverDot.classList.add('hidden');
    tooltip.classList.add('hidden');
  });

  wrap.append(svg, tooltip);
  container.appendChild(wrap);

  // Region legend (Red > Yellow > Green prevalence)
  const regionLegend = document.createElement('div');
  regionLegend.className = 'chart-region-legend';
  regionLegend.innerHTML = `
    <span><i class="swatch swatch-loss"></i>Pérdida</span>
    <span><i class="swatch swatch-cost"></i>Coste (bajo discontinua)</span>
    <span><i class="swatch swatch-profit"></i>Ganancia</span>
    <span><i class="swatch swatch-rev"></i>Ingresos</span>
  `;
  container.appendChild(regionLegend);

  // Sensitivity chips
  if (series.length > 0) {
    const sens = document.createElement('div');
    sens.className = 'sens-chips';
    for (const s of series) {
      const chip = document.createElement('span');
      const isCurrent = Math.abs(s.fee - entryFee) < 0.005;
      chip.className = isCurrent ? 'sens-chip active' : 'sens-chip';
      const beText = s.breakEven === null ? '—' : `${s.breakEven} jug.`;
      chip.textContent = `${formatMoneyCompact(s.fee, currency)} → ${beText}`;
      sens.appendChild(chip);
    }
    container.appendChild(sens);
  }
}

export function renderPayoutChart(container, payouts, entryFee = 0, currency = 'eur', playerReturnPct = 0) {
  container.textContent = '';

  const p = payouts || {
    positions: [],
    groups: [],
    paidPlayers: 0,
    recoverEntryCount: 0,
    expectedValue: 0,
    expectedNet: 0,
    unassignedValue: 0,
    raffleUnits: 0,
    rafflePoolMarket: 0,
    raffleExpectedValue: 0,
    estimatedWinners: 0,
    feelGoodPct: 0,
  };
  const totalPlayers = p.positions.length;

  // Summary chips
  const chips = document.createElement('div');
  chips.className = 'payout-summary payout-summary-5';

  const makeChip = (label, value, tone = '') => {
    const c = document.createElement('div');
    c.className = `payout-chip${tone ? ` tone-${tone}` : ''}`;
    const l = document.createElement('span');
    l.textContent = label;
    const v = document.createElement('strong');
    v.textContent = value;
    c.append(l, v);
    return c;
  };

  const estWinners = p.estimatedWinners ?? p.paidPlayers;
  const feelGood = Number.isFinite(p.feelGoodPct) ? p.feelGoodPct : 0;

  chips.append(
    makeChip('Con premio', `${p.paidPlayers}/${totalPlayers}`),
    makeChip(
      'Salen con premio (Feel-Good)',
      `${estWinners}/${totalPlayers} · ${feelGood.toFixed(0)}%`,
      feelGood >= 50 ? 'pos' : ''
    ),
    makeChip('Recuperan entrada', `${p.recoverEntryCount}/${totalPlayers}`),
    makeChip(
      'Valor esperado/jug.',
      `${formatMoney(p.expectedValue, currency)} (${p.expectedNet >= 0 ? '+' : ''}${formatMoney(
        p.expectedNet,
        currency
      )})`,
      p.expectedNet >= 0 ? 'pos' : 'neg'
    ),
    makeChip('Retorno al jugador', `RTP ${playerReturnPct.toFixed(1)}%`)
  );
  container.appendChild(chips);

  if (!totalPlayers || (!p.groups.length && !(p.raffleUnits > 0))) {
    const empty = document.createElement('div');
    empty.className = 'payout-empty';
    empty.textContent = 'Añade jugadores y premios con puesto para ver la rentabilidad por posición.';
    container.appendChild(empty);
    return;
  }

  const maxVal = Math.max(entryFee * 1.1, ...p.groups.map((g) => g.value), 1);
  const feeMarkerPct = entryFee > 0 ? Math.min(100, (entryFee / maxVal) * 100) : null;

  const list = document.createElement('div');
  list.className = 'payout-list';

  const appendPrizeHoverCard = (row, prizes, heading) => {
    if (!Array.isArray(prizes) || prizes.length === 0) return;
    row.classList.add('has-prizes');
    row.tabIndex = 0;

    const tip = document.createElement('div');
    tip.className = 'payout-hover-card';
    tip.setAttribute('role', 'tooltip');

    const head = document.createElement('div');
    head.className = 'payout-hover-head';
    head.textContent = heading;
    tip.appendChild(head);

    const itemsWrap = document.createElement('div');
    itemsWrap.className = 'payout-hover-items';
    for (const pr of prizes) {
      const itemEl = document.createElement('div');
      itemEl.className = 'payout-hover-item';
      const imgSrc = String(pr.imageSmall || pr.imageUrl || '').trim();
      if (/^https:\/\//i.test(imgSrc)) {
        const img = document.createElement('img');
        img.className = 'payout-hover-thumb';
        img.src = imgSrc;
        img.alt = pr.name || 'Carta';
        img.loading = 'lazy';
        itemEl.appendChild(img);
      }
      const info = document.createElement('div');
      info.className = 'payout-hover-info';
      const nameEl = document.createElement('strong');
      nameEl.textContent = pr.qty > 1 ? `${pr.qty}× ${pr.name}` : pr.name;
      const valLine = document.createElement('span');
      valLine.textContent = formatMoney(pr.value || 0, currency);
      info.append(nameEl, valLine);
      itemEl.appendChild(info);
      itemsWrap.appendChild(itemEl);
    }
    tip.appendChild(itemsWrap);
    row.appendChild(tip);
  };

  for (const g of p.groups) {
    const row = document.createElement('div');
    row.className = 'payout-row';

    const rangeLabel = formatPlaceRange(g.from, g.to, g.value <= 0);
    const label = document.createElement('div');
    label.className = 'payout-label';
    label.textContent = rangeLabel;

    const track = document.createElement('div');
    track.className = 'payout-track';
    const fill = document.createElement('div');
    fill.className = `payout-fill ${
      g.value <= 0 ? 'is-zero' : g.net >= 0 ? 'is-pos' : 'is-partial'
    }`;
    fill.style.width = `${Math.max(0, Math.min(100, (g.value / maxVal) * 100))}%`;
    track.appendChild(fill);

    if (feeMarkerPct !== null) {
      const marker = document.createElement('span');
      marker.className = 'payout-fee-marker';
      marker.style.left = `${feeMarkerPct}%`;
      marker.title = `Entrada: ${formatMoney(entryFee, currency)}`;
      track.appendChild(marker);
    }

    const nums = document.createElement('div');
    nums.className = 'payout-nums';
    const valEl = document.createElement('strong');
    valEl.textContent = formatMoney(g.value, currency);
    const metaEl = document.createElement('span');
    metaEl.className = g.net > 0 ? 'is-pos' : g.net < 0 ? 'is-neg' : '';
    const netText = `${g.net > 0 ? '+' : ''}${formatMoney(g.net, currency)}`;
    const roiText = g.roiPct === null ? '—' : `${g.roiPct > 0 ? '+' : ''}${g.roiPct.toFixed(0)}%`;
    metaEl.textContent = `${netText} · ROI ${roiText}`;
    nums.append(valEl, metaEl);

    row.append(label, track, nums);
    appendPrizeHoverCard(row, g.prizes, `Premios · ${rangeLabel}`);
    list.appendChild(row);
  }

  if (p.raffleUnits > 0) {
    const raffleRow = document.createElement('div');
    raffleRow.className = 'payout-row payout-row-raffle';

    const label = document.createElement('div');
    label.className = 'payout-label';
    label.textContent = `Sorteo (${p.raffleUnits} uds.)`;

    const track = document.createElement('div');
    track.className = 'payout-track';
    const fill = document.createElement('div');
    fill.className = 'payout-fill is-raffle';
    fill.style.width = `${Math.max(6, Math.min(100, (p.rafflePoolMarket / maxVal) * 100))}%`;
    track.appendChild(fill);

    const nums = document.createElement('div');
    nums.className = 'payout-nums';
    const valEl = document.createElement('strong');
    valEl.textContent = `${formatMoney(p.rafflePoolMarket, currency)} PVP`;
    const metaEl = document.createElement('span');
    metaEl.className = 'is-pos';
    metaEl.textContent = `+${formatMoney(p.raffleExpectedValue, currency)} / jug.`;
    nums.append(valEl, metaEl);

    raffleRow.append(label, track, nums);
    appendPrizeHoverCard(raffleRow, p.rafflePrizes, 'Premios de sorteo');
    list.appendChild(raffleRow);
  }

  container.appendChild(list);

  if (p.unassignedValue > 0) {
    const warn = document.createElement('p');
    warn.className = 'payout-warn';
    warn.textContent = `${formatMoney(
      p.unassignedValue,
      currency
    )} en premios con puesto no reconocido (usa 1º, 3º-4º, Top 8, Sorteo o Participación).`;
    container.appendChild(warn);
  }

  const note = document.createElement('p');
  note.className = 'field-hint payout-note';
  note.textContent = 'Calculado con valor de mercado (lo que percibe el jugador).';
  container.appendChild(note);
}

function formatShortDate(isoDate) {
  const s = String(isoDate || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return `${s.slice(8, 10)}/${s.slice(5, 7)}`;
  }
  return s.slice(0, 10) || '—';
}

export function renderTimelineChart(container, timeline = [], currency = 'eur') {
  container.textContent = '';

  if (!Array.isArray(timeline) || timeline.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'payout-empty';
    empty.textContent = 'Guarda torneos realizados para visualizar la evolución de ingresos, costes y beneficio neto.';
    container.appendChild(empty);
    return;
  }

  const W = 640;
  const H = 260;
  const M = { left: 60, right: 20, top: 24, bottom: 38 };
  const plotW = W - M.left - M.right;
  const plotH = H - M.top - M.bottom;

  const vals = timeline.flatMap((t) => [t.revenue || 0, t.totalCost || 0, t.netProfit || 0, 0]);
  const rawMin = Math.min(0, ...vals);
  const rawMax = Math.max(10, ...vals);
  const step = niceStep(rawMax - rawMin, 4);
  const yMin = Math.floor(rawMin / step) * step;
  const yMax = Math.ceil(rawMax / step) * step;
  const yRange = Math.max(1, yMax - yMin);

  const yOf = (v) => M.top + plotH - ((v - yMin) / yRange) * plotH;
  const yZero = yOf(0);
  const slotW = plotW / timeline.length;
  const xCenter = (i) => M.left + (i + 0.5) * slotW;
  const barW = Math.max(4, Math.min(18, slotW * 0.28));

  const wrap = document.createElement('div');
  wrap.className = 'chart-wrap';

  const svg = el('svg', {
    viewBox: `0 0 ${W} ${H}`,
    class: 'breakeven-svg timeline-svg',
    role: 'img',
    'aria-label': `Evolución temporal de ${timeline.length} torneos`,
  });

  // Grid & Y ticks
  for (let yVal = yMin; yVal <= yMax + 1e-6; yVal += step) {
    const yy = yOf(yVal);
    svg.appendChild(
      el('line', {
        x1: M.left,
        x2: W - M.right,
        y1: yy,
        y2: yy,
        class: Math.abs(yVal) < 1e-6 ? 'chart-zero-line' : 'chart-grid-line',
      })
    );
    svg.appendChild(
      el(
        'text',
        {
          x: M.left - 8,
          y: yy + 3.5,
          class: 'chart-tick chart-tick-y',
          'text-anchor': 'end',
        },
        formatMoneyCompact(yVal, currency)
      )
    );
  }

  // Bars for revenue and totalCost
  const linePoints = [];
  const maxLabels = 8;
  const labelStride = Math.max(1, Math.ceil(timeline.length / maxLabels));

  timeline.forEach((t, i) => {
    const cx = xCenter(i);
    const rev = Math.max(0, t.revenue || 0);
    const cost = Math.max(0, t.totalCost || 0);
    const net = t.netProfit || 0;

    const yRev = yOf(rev);
    svg.appendChild(
      el('rect', {
        x: cx - barW - 1.5,
        y: yRev,
        width: barW,
        height: Math.max(0, yZero - yRev),
        rx: 2,
        class: 'timeline-bar-rev',
      })
    );

    const yCost = yOf(cost);
    svg.appendChild(
      el('rect', {
        x: cx + 1.5,
        y: yCost,
        width: barW,
        height: Math.max(0, yZero - yCost),
        rx: 2,
        class: 'timeline-bar-cost',
      })
    );

    linePoints.push(`${cx.toFixed(1)},${yOf(net).toFixed(1)}`);

    if (i % labelStride === 0 || i === timeline.length - 1) {
      svg.appendChild(
        el(
          'text',
          {
            x: cx,
            y: H - 14,
            class: 'chart-tick',
            'text-anchor': 'middle',
          },
          formatShortDate(t.playedAt)
        )
      );
    }
  });

  // Net profit line
  if (linePoints.length > 1) {
    svg.appendChild(
      el('path', {
        d: `M${linePoints.join(' L')}`,
        fill: 'none',
        class: 'timeline-line-net',
      })
    );
  }

  // Dots
  timeline.forEach((t, i) => {
    const cx = xCenter(i);
    const net = t.netProfit || 0;
    svg.appendChild(
      el('circle', {
        cx,
        cy: yOf(net),
        r: 4.5,
        class: net >= 0 ? 'timeline-dot-pos' : 'timeline-dot-neg',
      })
    );
  });

  // Tooltip & hover targets
  const tooltip = document.createElement('div');
  tooltip.className = 'chart-tooltip hidden';
  tooltip.setAttribute('aria-hidden', 'true');

  const hoverLine = el('line', {
    x1: 0,
    x2: 0,
    y1: M.top,
    y2: H - M.bottom,
    class: 'chart-hover-line hidden',
  });
  svg.appendChild(hoverLine);

  const hitLayer = el('g', { class: 'chart-hit-layer' });
  timeline.forEach((t, i) => {
    const cx = xCenter(i);
    const rect = el('rect', {
      x: M.left + i * slotW,
      y: M.top,
      width: Math.max(4, slotW),
      height: plotH,
      fill: 'transparent',
      class: 'chart-hit-rect',
    });
    const net = t.netProfit || 0;
    rect.addEventListener('mouseenter', () => {
      hoverLine.setAttribute('x1', String(cx));
      hoverLine.setAttribute('x2', String(cx));
      hoverLine.classList.remove('hidden');
      tooltip.textContent = `${t.playedAt || ''} · ${t.name || 'Torneo'} · ${
        t.players ?? 0
      } jug. · Recaudación ${formatMoney(t.revenue || 0, currency)} · Coste ${formatMoney(
        t.totalCost || 0,
        currency
      )} · Neto ${formatMoney(net, currency)}`;
      const pctX = (cx / W) * 100;
      tooltip.style.left = `${Math.min(78, Math.max(22, pctX))}%`;
      tooltip.classList.remove('hidden');
      tooltip.classList.toggle('is-neg', net < 0);
    });
    hitLayer.appendChild(rect);
  });
  svg.appendChild(hitLayer);

  wrap.addEventListener('mouseleave', () => {
    hoverLine.classList.add('hidden');
    tooltip.classList.add('hidden');
  });

  wrap.append(svg, tooltip);
  container.appendChild(wrap);

  // Legend
  const legend = document.createElement('div');
  legend.className = 'timeline-legend';
  legend.innerHTML = `
    <span><i class="dot dot-tl-rev"></i>Recaudación</span>
    <span><i class="dot dot-tl-cost"></i>Coste total</span>
    <span><i class="dot dot-tl-net"></i>Beneficio neto</span>
  `;
  container.appendChild(legend);
}

export function renderFormatRanking(container, byFormat = [], currency = 'eur') {
  container.textContent = '';

  if (!Array.isArray(byFormat) || byFormat.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'payout-empty';
    empty.textContent = 'Sin datos suficientes por formato.';
    container.appendChild(empty);
    return;
  }

  const sorted = [...byFormat].sort((a, b) => (b.totalNetProfit || 0) - (a.totalNetProfit || 0));
  const maxAbs = Math.max(1, ...sorted.map((f) => Math.abs(f.totalNetProfit || 0)));

  const list = document.createElement('div');
  list.className = 'format-ranking-list';

  for (const f of sorted) {
    const row = document.createElement('div');
    row.className = 'format-rank-row';

    const head = document.createElement('div');
    head.className = 'format-rank-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'format-rank-title';
    const nameEl = document.createElement('strong');
    nameEl.textContent = String(f.format || 'other').toUpperCase();
    const countEl = document.createElement('span');
    countEl.className = 'badge badge-neutral';
    countEl.textContent = `${f.tournaments} ${f.tournaments === 1 ? 'torneo' : 'torneos'}`;
    const attEl = document.createElement('span');
    attEl.className = 'format-rank-att';
    attEl.textContent = `Media ${(f.avgPlayers || 0).toFixed(1)} jug.`;

    const delta = Number(f.avgAttendanceDelta || 0);
    const deltaEl = document.createElement('span');
    deltaEl.className = `badge ${delta > 0.05 ? 'badge-pos' : delta < -0.05 ? 'badge-missing' : 'badge-neutral'}`;
    deltaEl.textContent = `Δ ${delta > 0 ? '+' : ''}${delta.toFixed(1)}`;
    titleWrap.append(nameEl, countEl, attEl, deltaEl);

    const profitEl = document.createElement('strong');
    profitEl.className = `format-rank-profit ${f.totalNetProfit >= 0 ? 'is-pos' : 'is-neg'}`;
    profitEl.textContent = formatMoney(f.totalNetProfit || 0, currency);

    head.append(titleWrap, profitEl);

    const track = document.createElement('div');
    track.className = 'payout-track';
    const fill = document.createElement('div');
    fill.className = `payout-fill ${f.totalNetProfit >= 0 ? 'is-pos' : 'is-neg-bar'}`;
    fill.style.width = `${Math.max(4, (Math.abs(f.totalNetProfit || 0) / maxAbs) * 100)}%`;
    track.appendChild(fill);

    const meta = document.createElement('div');
    meta.className = 'format-rank-meta';
    meta.textContent = `${formatMoney(f.profitPerPlayer || 0, currency)}/jug. · RTP ${(
      f.avgRtpPct || 0
    ).toFixed(0)}% · Feel-Good ${(f.avgFeelGoodPct || 0).toFixed(0)}%`;

    row.append(head, track, meta);
    list.appendChild(row);
  }

  container.appendChild(list);
}

export function renderPrizeMixChart(container, prizeMix = {}, currency = 'eur') {
  container.textContent = '';

  const categories = [
    { key: 'cards', label: 'Cartas' },
    { key: 'vouchers', label: 'Vales tienda' },
    { key: 'sealed', label: 'Sellado dist.' },
    { key: 'raffleStock', label: 'Stock / Sorteo' },
    { key: 'other', label: 'Otros' },
  ];

  const rows = categories.map((c) => {
    const entry = prizeMix?.[c.key] || { cost: 0, market: 0 };
    return {
      ...c,
      cost: Number(entry.cost) || 0,
      market: Number(entry.market) || 0,
    };
  });

  const maxVal = Math.max(0, ...rows.flatMap((r) => [r.cost, r.market]));
  if (maxVal <= 0) {
    const empty = document.createElement('div');
    empty.className = 'payout-empty';
    empty.textContent = 'Sin premios registrados en este periodo.';
    container.appendChild(empty);
    return;
  }

  const list = document.createElement('div');
  list.className = 'prize-mix-list';

  for (const r of rows) {
    const item = document.createElement('div');
    item.className = 'prize-mix-row';

    const head = document.createElement('div');
    head.className = 'prize-mix-head';
    const label = document.createElement('strong');
    label.textContent = r.label;

    const nums = document.createElement('span');
    nums.className = 'prize-mix-nums';
    const lev = r.cost > 0 ? r.market / r.cost : r.market > 0 ? Infinity : 1;
    const levText = Number.isFinite(lev) ? `${lev.toFixed(2)}x` : '∞';
    nums.textContent = `Coste ${formatMoney(r.cost, currency)} · PVP ${formatMoney(
      r.market,
      currency
    )} (${levText})`;
    head.append(label, nums);

    const bars = document.createElement('div');
    bars.className = 'prize-mix-bars';

    const costTrack = document.createElement('div');
    costTrack.className = 'prize-mix-track';
    const costFill = document.createElement('div');
    costFill.className = 'prize-mix-fill is-cost';
    costFill.style.width = `${r.cost > 0 ? Math.max(2, (r.cost / maxVal) * 100) : 0}%`;
    costTrack.appendChild(costFill);

    const mktTrack = document.createElement('div');
    mktTrack.className = 'prize-mix-track';
    const mktFill = document.createElement('div');
    mktFill.className = 'prize-mix-fill is-market';
    mktFill.style.width = `${r.market > 0 ? Math.max(2, (r.market / maxVal) * 100) : 0}%`;
    mktTrack.appendChild(mktFill);

    bars.append(costTrack, mktTrack);
    item.append(head, bars);
    list.appendChild(item);
  }

  const legend = document.createElement('div');
  legend.className = 'timeline-legend';
  legend.innerHTML = `
    <span><i class="dot dot-mix-cost"></i>Coste real</span>
    <span><i class="dot dot-mix-market"></i>PVP percibido</span>
  `;

  container.append(list, legend);
}
