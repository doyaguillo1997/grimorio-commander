// Native Interactive Walkthrough Simulator (no video files required)
// Accurate in-canvas SVG mask spotlight, floating explanatory callout,
// real Red>Yellow>Green break-even chart, theme-matched virtual cursor,
// calm human pacing with speed & prev/next controls.

function el(tag, attrs = {}, text = '') {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'className') node.className = v;
    else if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (text) node.textContent = text;
  return node;
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  return node;
}

const GUEST_SCENES = [
  {
    id: 'mode',
    title: '1. Modo de cálculo arriba',
    caption:
      'El selector superior agrupa la calculadora como aplicaciones distintas: Beneficio fijo (€) o % Margen. Siempre fijo junto a los KPIs.',
    duration: 7800,
    target: '[data-tut-target="mode"]',
    calloutPos: 'bottom',
  },
  {
    id: 'attendance',
    title: '2. Asistencia y mesas',
    caption:
      'Ajusta el número de jugadores previstos en la barra derecha. Los KPIs de arriba se actualizan solos y agrupan mesas de 4.',
    duration: 7800,
    target: '[data-tut-target="players"]',
    calloutPos: 'left',
  },
  {
    id: 'credit',
    title: '3. Premios en crédito de tienda',
    caption:
      'El bote parte de la recaudación. Puedes editar cada puesto, cambiar su % a mano o añadir nuevos puestos según tu margen.',
    duration: 8800,
    target: '[data-tut-target="credit"]',
    calloutPos: 'top',
  },
  {
    id: 'breakeven',
    title: '4. Gráfica de equilibrio',
    caption:
      'Amarillo marca el coste bajo la línea discontinua, rojo es pérdida y verde es ganancia (Rojo > Amarillo > Verde). Arrastra la línea azul.',
    duration: 9200,
    target: '[data-tut-target="chart"]',
    calloutPos: 'top',
  },
];

const AUTH_EXTRA_SCENES = [
  {
    id: 'entry-mode',
    title: '5. Entrada fija y propuestas',
    caption:
      'Con cuenta gratuita desbloqueas el modo Entrada fija y propuestas automáticas de cartas Commander y cEDH (+20% en RL/≤2003).',
    duration: 8400,
    target: '[data-tut-target="proposals"]',
    calloutPos: 'bottom',
  },
  {
    id: 'cards',
    title: '6. Cartas y stock parado',
    caption:
      'Añade singles con precios reales de mercado, sellado de distribuidor y artículos de sorteo para dar salida a stock sin rotación.',
    duration: 8400,
    target: '[data-tut-target="cards"]',
    calloutPos: 'top',
  },
  {
    id: 'tiers',
    title: '7. Tramos colapsables',
    caption:
      'Crea tramos (+24, +32 jug.) y colapsa cada bloque cuando quieras. La entrada base no cambia y ves si cada escalón se cubre.',
    duration: 8600,
    target: '[data-tut-target="tiers"]',
    calloutPos: 'top',
  },
  {
    id: 'history',
    title: '8. Guardar y Reiniciar abajo',
    caption:
      'Al final de la barra lateral tienes Guardar torneo y Reiniciar. Tus torneos se guardan privados para ver evolución en Analítica.',
    duration: 8200,
    target: '[data-tut-target="save"]',
    calloutPos: 'left',
  },
];

function getRelativeRect(target, ancestor) {
  let left = 0;
  let top = 0;
  let node = target;
  while (node && node !== ancestor) {
    left += node.offsetLeft || 0;
    top += node.offsetTop || 0;
    node = node.offsetParent;
  }
  if (node !== ancestor) {
    const tRect = target.getBoundingClientRect();
    const aRect = ancestor.getBoundingClientRect();
    return {
      left: tRect.left - aRect.left,
      top: tRect.top - aRect.top,
      width: tRect.width,
      height: tRect.height,
    };
  }
  return {
    left,
    top,
    width: target.offsetWidth,
    height: target.offsetHeight,
  };
}

function getActiveTheme() {
  return document.documentElement.dataset.theme === 'space-marines' ? 'space-marines' : 'chaos';
}

export function createTutorialPlayer({ isAuthenticatedFn, onGoCalculator } = {}) {
  const mount = document.getElementById('tutorial-player-mount');
  if (!mount) {
    return { start() {}, stop() {}, refreshAuthMode() {} };
  }

  let isAuthed = Boolean(isAuthenticatedFn?.());
  let scenes = isAuthed ? [...GUEST_SCENES, ...AUTH_EXTRA_SCENES] : [...GUEST_SCENES];
  let currentIdx = 0;
  let playing = false;
  let speed = 1;
  let timers = [];
  let progressRaf = null;
  let sceneStartedAt = 0;
  let activeSceneDuration = GUEST_SCENES[0].duration;
  let currentTargetSelector = null;
  let currentCalloutPos = 'bottom';

  mount.textContent = '';
  const root = el('div', { className: 'tut-player surface-card' });

  // Toolbar
  const toolbar = el('div', { className: 'tut-toolbar' });
  const leftCtrls = el('div', { className: 'tut-ctrls' });
  const btnPrev = el('button', { type: 'button', className: 'mac-btn mac-btn-secondary mac-btn-sm', title: 'Paso anterior' }, '◀ Anterior');
  const btnPlay = el('button', { type: 'button', className: 'mac-btn mac-btn-primary mac-btn-sm' }, '⏸ Pausar');
  const btnNext = el('button', { type: 'button', className: 'mac-btn mac-btn-secondary mac-btn-sm', title: 'Siguiente paso' }, 'Siguiente ▶');
  const btnRestart = el('button', { type: 'button', className: 'mac-btn mac-btn-secondary mac-btn-sm' }, '↺ Reiniciar');
  const modeBadge = el('span', { className: 'badge badge-leverage' }, '');
  leftCtrls.append(btnPrev, btnPlay, btnNext, btnRestart, modeBadge);

  const rightCtrls = el('div', { className: 'tut-ctrls' });
  const speedWrap = el('div', { className: 'segmented tut-speed-seg', role: 'group', 'aria-label': 'Velocidad del tutorial' });
  const speedButtons = [0.75, 1, 1.5].map((spd) => {
    const b = el('button', { type: 'button', className: `seg-btn${spd === 1 ? ' active' : ''}`, 'data-tut-speed': String(spd) }, `${spd}x`);
    b.addEventListener('click', () => {
      speed = spd;
      speedButtons.forEach((x) => x.classList.toggle('active', x === b));
      if (playing) runScene(currentIdx);
    });
    return b;
  });
  speedButtons.forEach((b) => speedWrap.appendChild(b));

  const btnGoCalc = el('button', { type: 'button', className: 'mac-btn mac-btn-secondary mac-btn-sm' }, 'Ir a la calculadora');
  btnGoCalc.addEventListener('click', () => {
    stop();
    onGoCalculator?.();
  });
  rightCtrls.append(speedWrap, btnGoCalc);
  toolbar.append(leftCtrls, rightCtrls);

  const chapters = el('div', { className: 'tut-chapters', role: 'tablist', 'aria-label': 'Capítulos del tutorial' });
  const progressTrack = el('div', { className: 'tut-progress-track' });
  const progressFill = el('div', { className: 'tut-progress-fill' });
  progressTrack.appendChild(progressFill);

  // Stage & scrollable viewport
  const stage = el('div', { className: 'tut-stage' });
  const viewport = el('div', { className: 'tut-viewport' });
  const canvas = el('div', { className: 'tut-canvas' });

  // Top mode bar + sticky 80% asymmetric KPI dock (mirrors real app)
  const dock = el('div', { className: 'tut-kpi-dock' });
  const modeSwitcher = el('div', { className: 'tut-mode-bar', 'data-tut-target': 'mode' });
  const mEntry = el('span', { className: 'tut-mode-pill tut-auth-only' }, 'Entrada fija');
  const mFixed = el('span', { className: 'tut-mode-pill is-active' }, 'Beneficio fijo');
  const mPct = el('span', { className: 'tut-mode-pill' }, '% Margen');
  modeSwitcher.append(mEntry, mFixed, mPct);

  const kpiStrip = el('div', { className: 'tut-kpi-strip' });
  const kpiEntryVal = el('strong', { className: 'tut-kpi-val' }, '8,00 €');
  const kpiEntryMeta = el('span', { className: 'tut-kpi-meta' }, '16 jug. · 4 mesas');
  const kpiCostVal = el('strong', { className: 'tut-kpi-val' }, '72,00 €');
  const kpiProfitVal = el('strong', { className: 'tut-kpi-val' }, '56,00 €');
  const kpiBeVal = el('strong', { className: 'tut-kpi-val' }, '9 jug.');

  const mkKpi = (label, valNode, meta, isHero = false) => {
    const cell = el('div', { className: `tut-kpi-cell${isHero ? ' is-hero' : ''}` });
    cell.append(el('span', { className: 'tut-kpi-lbl' }, label), valNode, el('span', { className: 'tut-kpi-meta' }, meta));
    return cell;
  };
  const kpiEntryCell = el('div', { className: 'tut-kpi-cell is-hero' });
  kpiEntryCell.append(el('span', { className: 'tut-kpi-lbl' }, 'Entrada por jugador'), kpiEntryVal, kpiEntryMeta);
  kpiStrip.append(
    kpiEntryCell,
    mkKpi('Coste premios', kpiCostVal, 'PVP: 120,00 €'),
    mkKpi('Beneficio neto', kpiProfitVal, 'Margen real'),
    mkKpi('Equilibrio', kpiBeVal, 'Mínimo para cubrir')
  );
  dock.append(modeSwitcher, kpiStrip);

  // Body mirroring real app: main left + sidebar right
  const simBody = el('div', { className: 'tut-sim-body' });
  const simMain = el('div', { className: 'tut-sim-main' });
  const simSide = el('div', { className: 'tut-sim-side' });

  // Auth proposals card
  const propCard = el('div', { className: 'tut-card tut-auth-only', 'data-tut-target': 'proposals' });
  propCard.appendChild(el('div', { className: 'tut-card-title' }, 'Propuestas automáticas · Commander & cEDH'));
  const propRow = el('div', { className: 'tut-chip-row' });
  propRow.append(
    el('span', { className: 'tut-chip is-active' }, '85% bote'),
    el('span', { className: 'tut-chip' }, 'Commander equilibrada'),
    el('span', { className: 'tut-chip' }, 'cEDH Mesa Final')
  );
  propCard.appendChild(propRow);

  // Credit prizes card (redesigned editable table)
  const creditCard = el('div', { className: 'tut-card', 'data-tut-target': 'credit' });
  const creditHead = el('div', { className: 'tut-card-head' });
  creditHead.append(
    el('span', { className: 'tut-card-title' }, '▾ Premios en crédito de tienda'),
    el('span', { className: 'tut-chip is-active' }, '+ Añadir puesto')
  );
  const creditPool = el('div', { className: 'tut-fake-input' }, 'Bote PVP: ');
  const creditPoolVal = el('span', { className: 'tut-typed' }, '128,00 € (= Recaudado)');
  creditPool.appendChild(creditPoolVal);
  const creditTable = el('div', { className: 'tut-mini-table' });
  const mkCreditRow = (place, pct, val) => {
    const r = el('div', { className: 'tut-mini-row' });
    r.append(el('span', {}, place), el('span', { className: 'tut-pct-pill' }, pct), el('strong', {}, val));
    return r;
  };
  const creditRow1 = mkCreditRow('1º', '45%', '57 € PVP');
  const creditRow2 = mkCreditRow('2º', '25%', '32 € PVP');
  const creditRow3 = mkCreditRow('3º-4º', '30%', '19 € × 2');
  const creditRowExtra = mkCreditRow('5º', '10%', '11 € PVP');
  creditRowExtra.classList.add('tut-row-added', 'hidden');
  creditTable.append(creditRow1, creditRow2, creditRow3, creditRowExtra);
  creditCard.append(creditHead, creditPool, creditTable);

  // Real styled Break-even SVG Chart card
  const chartCard = el('div', { className: 'tut-card', 'data-tut-target': 'chart' });
  const chartHead = el('div', { className: 'tut-card-head' });
  chartHead.append(
    el('span', { className: 'tut-card-title' }, 'Punto de equilibrio interactivo'),
    el('span', { className: 'tut-kpi-meta' }, 'Rojo > Amarillo > Verde')
  );
  const CW = 460;
  const CH = 186;
  const CM = { left: 42, right: 16, top: 18, bottom: 28 };
  const cPlotW = CW - CM.left - CM.right;
  const cPlotH = CH - CM.top - CM.bottom;
  const cMaxN = 32;
  const cYMax = 280;
  const cxOf = (n) => CM.left + (n / cMaxN) * cPlotW;
  const cyOf = (v) => CM.top + cPlotH - (Math.max(0, Math.min(cYMax, v)) / cYMax) * cPlotH;

  const chartSvg = svgEl('svg', { viewBox: `0 0 ${CW} ${CH}`, className: 'tut-svg tut-be-svg' });
  // Grid lines & Y ticks
  for (let v = 0; v <= cYMax; v += 70) {
    const yy = cyOf(v);
    chartSvg.appendChild(svgEl('line', { x1: CM.left, x2: CW - CM.right, y1: yy, y2: yy, className: 'chart-grid-line' }));
    const t = svgEl('text', { x: CM.left - 6, y: yy + 3.5, class: 'chart-tick', 'text-anchor': 'end' });
    t.textContent = `${v} €`;
    chartSvg.appendChild(t);
  }
  for (let n = 0; n <= cMaxN; n += 8) {
    const t = svgEl('text', { x: cxOf(n), y: CH - 10, class: 'chart-tick', 'text-anchor': 'middle' });
    t.textContent = String(n);
    chartSvg.appendChild(t);
  }

  // Stepped cost segments: 0..24 cost 72€, 24..32 cost 128€
  const tutSegments = [
    { x0: 0, x1: 24, cost: 72 },
    { x0: 24, x1: 32, cost: 128 },
  ];
  const tutCostAt = (n) => (n >= 24 ? 128 : 72);
  const tutAreas = svgEl('g', { class: 'tut-areas' });
  const costPathD = `M${cxOf(0)},${cyOf(72)} L${cxOf(24)},${cyOf(72)} L${cxOf(24)},${cyOf(128)} L${cxOf(32)},${cyOf(128)}`;
  const costLine = svgEl('path', { d: costPathD, fill: 'none', class: 'chart-line-cost' });
  const tierLine = svgEl('line', { x1: cxOf(24), x2: cxOf(24), y1: CM.top, y2: cyOf(0), class: 'chart-tier-line' });
  const tierTxt = svgEl('text', { x: cxOf(24) + 3, y: CM.top + 10, class: 'chart-tier-label' });
  tierTxt.textContent = '+24j';
  const revLine = svgEl('line', { x1: cxOf(0), y1: cyOf(0), x2: cxOf(32), y2: cyOf(256), class: 'chart-line-rev-current' });
  const beDot = svgEl('circle', { cx: cxOf(9), cy: cyOf(72), r: 4.5, class: 'chart-dot-current' });
  const beLbl = svgEl('text', { x: cxOf(9) + 6, y: cyOf(72) - 8, class: 'chart-be-label' });
  beLbl.textContent = '9 jug.';
  const revHandle = svgEl('circle', { cx: cxOf(16), cy: cyOf(128), r: 7, class: 'chart-slope-handle' });
  chartSvg.append(tutAreas, costLine, tierLine, tierTxt, revLine, beDot, beLbl, revHandle);

  const chartLegend = el('div', { className: 'chart-region-legend tut-legend' });
  chartLegend.innerHTML =
    '<span><i class="swatch swatch-loss"></i>Pérdida</span><span><i class="swatch swatch-cost"></i>Coste</span><span><i class="swatch swatch-profit"></i>Ganancia</span>';
  chartCard.append(chartHead, chartSvg, chartLegend);

  function updateTutChart(fee) {
    while (tutAreas.firstChild) tutAreas.removeChild(tutAreas.firstChild);
    const poly = (pts) => pts.map(([px, py]) => `${cxOf(px).toFixed(1)},${cyOf(py).toFixed(1)}`).join(' ');
    const profitPolys = [];
    const costPolys = [];
    const lossPolys = [];
    for (const seg of tutSegments) {
      const cuts = [seg.x0];
      if (fee > 0) {
        const xc = seg.cost / fee;
        if (xc > seg.x0 + 1e-4 && xc < seg.x1 - 1e-4) cuts.push(xc);
      }
      cuts.push(seg.x1);
      for (let i = 0; i < cuts.length - 1; i += 1) {
        const a = cuts[i];
        const b = cuts[i + 1];
        const rA = fee * a;
        const rB = fee * b;
        const rMid = fee * ((a + b) / 2);
        if (rMid < seg.cost) {
          costPolys.push(poly([[a, 0], [a, rA], [b, rB], [b, 0]]));
          lossPolys.push(poly([[a, rA], [a, seg.cost], [b, seg.cost], [b, rB]]));
        } else {
          costPolys.push(poly([[a, 0], [a, seg.cost], [b, seg.cost], [b, 0]]));
          profitPolys.push(poly([[a, seg.cost], [a, rA], [b, rB], [b, seg.cost]]));
        }
      }
    }
    profitPolys.forEach((p) => tutAreas.appendChild(svgEl('polygon', { points: p, class: 'chart-area-profit' })));
    costPolys.forEach((p) => tutAreas.appendChild(svgEl('polygon', { points: p, class: 'chart-area-cost' })));
    lossPolys.forEach((p) => tutAreas.appendChild(svgEl('polygon', { points: p, class: 'chart-area-loss' })));

    revLine.setAttribute('y2', String(cyOf(fee * cMaxN)));
    revHandle.setAttribute('cy', String(cyOf(fee * 16)));
    const be = Math.max(1, Math.min(cMaxN, Math.ceil(tutCostAt(0) / Math.max(0.5, fee))));
    beDot.setAttribute('cx', String(cxOf(be)));
    beDot.setAttribute('cy', String(cyOf(Math.min(cYMax, fee * be))));
    beLbl.setAttribute('x', String(cxOf(be) + 6));
    beLbl.setAttribute('y', String(Math.max(CM.top + 12, cyOf(Math.min(cYMax, fee * be)) - 8)));
    beLbl.textContent = `${be} jug.`;
  }
  updateTutChart(8);

  // Auth-only cards
  const cardsCard = el('div', { className: 'tut-card tut-auth-only', 'data-tut-target': 'cards' });
  cardsCard.appendChild(el('div', { className: 'tut-card-title' }, 'Añadir premios · Cartas y stock parado'));
  const searchBar = el('div', { className: 'tut-fake-input' }, 'Buscar carta: ');
  const typedText = el('span', { className: 'tut-typed' }, '');
  searchBar.appendChild(typedText);
  const searchBadge = el('div', { className: 'tut-mini-row' });
  searchBadge.append(el('span', {}, 'Rhystic Study · WOT'), el('strong', {}, '38,00 € · Añadida'));
  cardsCard.append(searchBar, searchBadge);

  const tiersCard = el('div', { className: 'tut-card tut-auth-only', 'data-tut-target': 'tiers' });
  tiersCard.appendChild(el('div', { className: 'tut-card-title' }, '▾ Premios por tramos (colapsables)'));
  const tierChips = el('div', { className: 'tut-chip-row' });
  tierChips.append(
    el('span', { className: 'tut-chip is-active' }, '▾ Base (16 jug.) · 8,00 €'),
    el('span', { className: 'tut-chip' }, '▸ ≥24 jug. · Cubierto')
  );
  tiersCard.appendChild(tierChips);

  simMain.append(propCard, creditCard, chartCard, cardsCard, tiersCard);

  // Right sidebar inside simulation (Save/Reset at bottom!)
  const playersCard = el('div', { className: 'tut-card', 'data-tut-target': 'players' });
  playersCard.appendChild(el('div', { className: 'tut-card-title' }, 'Asistencia prevista'));
  const playerChipRow = el('div', { className: 'tut-chip-row' });
  const p12 = el('span', { className: 'tut-chip' }, '12');
  const p16 = el('span', { className: 'tut-chip is-active' }, '16');
  const p24 = el('span', { className: 'tut-chip' }, '24');
  playerChipRow.append(p12, p16, p24);
  playersCard.appendChild(playerChipRow);

  const paramsCard = el('div', { className: 'tut-card' });
  paramsCard.appendChild(el('div', { className: 'tut-card-title' }, 'Parámetros del modo'));
  const marginVal = el('div', { className: 'tut-fake-input' }, 'Beneficio: 48 €');
  paramsCard.appendChild(marginVal);

  const breakdownCard = el('div', { className: 'tut-card' });
  breakdownCard.appendChild(el('div', { className: 'tut-card-title' }, 'Desglose económico'));
  const brTrack = el('div', { className: 'bar-track' });
  brTrack.append(
    el('div', { className: 'bar-seg bar-prizes', style: 'width:56%' }),
    el('div', { className: 'bar-seg bar-profit', style: 'width:44%' })
  );
  breakdownCard.appendChild(brTrack);

  const saveCard = el('div', { className: 'tut-card tut-auth-only', 'data-tut-target': 'save' });
  const saveBtn = el('span', { className: 'tut-fake-btn' }, 'Guardar torneo');
  const resetBtn = el('span', { className: 'tut-fake-btn is-sec' }, 'Reiniciar');
  saveCard.append(saveBtn, resetBtn);

  simSide.append(playersCard, paramsCard, breakdownCard, saveCard);
  simBody.append(simMain, simSide);
  canvas.append(dock, simBody);

  // --- In-canvas Dimmed SVG Mask Overlay + Spotlight + Callout + Ripple + Cursor ---
  const dimSvg = svgEl('svg', { className: 'tut-dim-svg hidden', 'aria-hidden': 'true' });
  const defs = svgEl('defs');
  const mask = svgEl('mask', { id: 'tut-spotlight-mask' });
  const maskBg = svgEl('rect', { x: 0, y: 0, width: '100%', height: '100%', fill: 'white' });
  const maskHole = svgEl('rect', { x: 0, y: 0, width: 0, height: 0, rx: 4, ry: 4, fill: 'black' });
  mask.append(maskBg, maskHole);
  defs.appendChild(mask);
  const dimRect = svgEl('rect', {
    x: 0,
    y: 0,
    width: '100%',
    height: '100%',
    mask: 'url(#tut-spotlight-mask)',
    class: 'tut-dim-fill',
  });
  dimSvg.append(defs, dimRect);

  const spotlight = el('div', { className: 'tut-spotlight hidden', 'aria-hidden': 'true' });
  const callout = el('div', { className: 'tut-callout hidden', role: 'status', 'aria-live': 'polite' });
  const calloutBadge = el('span', { className: 'badge badge-leverage' }, '');
  const calloutTitle = el('strong', { className: 'tut-callout-title' }, '');
  const calloutText = el('p', { className: 'tut-callout-text' }, '');
  callout.append(calloutBadge, calloutTitle, calloutText);

  const ripple = el('div', { className: 'tut-ripple hidden', 'aria-hidden': 'true' });
  const cursor = el('div', { className: 'tut-cursor hidden', 'aria-hidden': 'true' });
  const cursorSvg = svgEl('svg', { viewBox: '0 0 24 24', width: '26', height: '26' });
  const cursorPath = svgEl('path', { d: 'M2 2l6 19 4-8 9-3L2 2z', 'stroke-width': '1.5', 'stroke-linejoin': 'miter' });
  cursorSvg.appendChild(cursorPath);
  cursor.appendChild(cursorSvg);

  canvas.append(dimSvg, spotlight, callout, ripple, cursor);
  viewport.appendChild(canvas);
  stage.appendChild(viewport);

  // Caption footer
  const captionBar = el('div', { className: 'tut-caption-bar' });
  const captionTitle = el('strong', { className: 'tut-caption-title' }, '');
  const captionText = el('span', { className: 'tut-caption-text' }, '');
  captionBar.append(captionTitle, captionText);

  root.append(toolbar, chapters, progressTrack, stage, captionBar);
  mount.appendChild(root);

  function syncCursorTheme() {
    const isLight = getActiveTheme() === 'space-marines';
    cursorPath.setAttribute('fill', isLight ? '#1d4ed8' : '#dc2626');
    cursorPath.setAttribute('stroke', isLight ? '#c59b27' : '#f59e0b');
  }
  syncCursorTheme();

  const themeObserver = new MutationObserver(syncCursorTheme);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  function clearTimers() {
    for (const id of timers) clearTimeout(id);
    timers = [];
    if (progressRaf) {
      cancelAnimationFrame(progressRaf);
      progressRaf = null;
    }
  }

  function later(fn, ms) {
    const scaled = Math.max(80, Math.round(ms / speed));
    const id = setTimeout(fn, scaled);
    timers.push(id);
    return id;
  }

  function rebuildChapterButtons() {
    chapters.textContent = '';
    scenes.forEach((s, idx) => {
      const btn = el('button', {
        type: 'button',
        className: `tut-chapter-btn${idx === currentIdx ? ' active' : ''}`,
        role: 'tab',
        'aria-selected': idx === currentIdx ? 'true' : 'false',
      }, s.title);
      btn.addEventListener('click', () => {
        currentIdx = idx;
        playing = true;
        btnPlay.textContent = '⏸ Pausar';
        runScene(currentIdx);
      });
      chapters.appendChild(btn);
    });
    modeBadge.textContent = isAuthed ? 'Modo completo (8 pasos)' : 'Modo sin registro (4 pasos)';
    mount.querySelectorAll('.tut-auth-only').forEach((node) => {
      node.classList.toggle('hidden', !isAuthed);
    });
  }

  function positionSpotlightAndCallout(selector, calloutPos = 'bottom', scrollIntoView = false) {
    const target = selector ? canvas.querySelector(selector) : null;
    if (!target || target.offsetParent === null) {
      dimSvg.classList.add('hidden');
      spotlight.classList.add('hidden');
      callout.classList.add('hidden');
      return null;
    }

    const cW = Math.max(canvas.scrollWidth, canvas.clientWidth);
    const cH = Math.max(canvas.scrollHeight, canvas.clientHeight);
    dimSvg.setAttribute('viewBox', `0 0 ${cW} ${cH}`);
    dimSvg.setAttribute('width', String(cW));
    dimSvg.setAttribute('height', String(cH));

    const r = getRelativeRect(target, canvas);
    const pad = 6;
    const x = Math.max(2, r.left - pad);
    const y = Math.max(2, r.top - pad);
    const w = r.width + pad * 2;
    const h = r.height + pad * 2;

    maskHole.setAttribute('x', String(x));
    maskHole.setAttribute('y', String(y));
    maskHole.setAttribute('width', String(w));
    maskHole.setAttribute('height', String(h));
    dimSvg.classList.remove('hidden');

    spotlight.style.left = `${x}px`;
    spotlight.style.top = `${y}px`;
    spotlight.style.width = `${w}px`;
    spotlight.style.height = `${h}px`;
    spotlight.classList.remove('hidden');

    // Place explanatory callout neatly without leaving canvas
    const coW = Math.min(290, cW - 24);
    let coLeft = x;
    let coTop = y + h + 12;

    if (calloutPos === 'top' && y > 130) {
      coTop = Math.max(8, y - 122);
    } else if (calloutPos === 'left' && x > coW + 24) {
      coLeft = x - coW - 14;
      coTop = Math.max(8, Math.min(cH - 126, y));
    } else if (calloutPos === 'bottom' || coTop + 120 > cH) {
      coTop = y + h + 12;
      if (coTop + 120 > cH) coTop = Math.max(8, y - 124);
    }
    coLeft = Math.max(12, Math.min(cW - coW - 12, coLeft));

    callout.style.width = `${coW}px`;
    callout.style.left = `${coLeft}px`;
    callout.style.top = `${coTop}px`;
    callout.classList.remove('hidden');

    if (scrollIntoView) {
      const vpH = viewport.clientHeight || 430;
      const topMost = Math.min(y, coTop);
      const bottomMost = Math.max(y + h, coTop + 115);
      const centerTarget = (topMost + bottomMost) / 2 - vpH / 2;
      viewport.scrollTo({ top: Math.max(0, centerTarget), behavior: 'smooth' });
    }

    return {
      x: r.left + r.width * 0.5,
      y: r.top + r.height * 0.5,
      rect: r,
    };
  }

  function moveCursor(x, y) {
    cursor.classList.remove('hidden');
    cursor.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
  }

  function triggerRipple(x, y) {
    ripple.style.left = `${Math.round(x)}px`;
    ripple.style.top = `${Math.round(y)}px`;
    ripple.classList.remove('hidden', 'is-anim');
    void ripple.offsetWidth;
    ripple.classList.add('is-anim');
  }

  function resetSimVisuals() {
    p12.classList.remove('is-active');
    p16.classList.add('is-active');
    p24.classList.remove('is-active');
    mFixed.classList.add('is-active');
    mPct.classList.remove('is-active');
    mEntry.classList.remove('is-active');
    creditPoolVal.textContent = '128,00 € (= Recaudado)';
    creditRowExtra.classList.add('hidden');
    kpiEntryVal.textContent = '8,00 €';
    kpiEntryMeta.textContent = '16 jug. · 4 mesas';
    kpiCostVal.textContent = '72,00 €';
    kpiProfitVal.textContent = '56,00 €';
    kpiBeVal.textContent = '9 jug.';
    marginVal.textContent = 'Beneficio: 48 €';
    typedText.textContent = '';
    saveBtn.textContent = 'Guardar torneo';
    updateTutChart(8);
  }

  function runSceneActions(scene) {
    resetSimVisuals();

    if (scene.id === 'mode') {
      later(() => {
        const pt = positionSpotlightAndCallout(scene.target, scene.calloutPos, false);
        if (!pt) return;
        const px = pt.rect.left + pt.rect.width * 0.78;
        const py = pt.rect.top + pt.rect.height * 0.55;
        moveCursor(px, py);
        later(() => {
          triggerRipple(px, py);
          mFixed.classList.remove('is-active');
          mPct.classList.add('is-active');
          marginVal.textContent = 'Margen: 50%';
          kpiEntryVal.textContent = '7,00 €';
          kpiProfitVal.textContent = '40,00 €';
        }, 1600);
      }, 900);
    } else if (scene.id === 'attendance') {
      later(() => {
        const pt = positionSpotlightAndCallout(scene.target, scene.calloutPos, false);
        if (!pt) return;
        const px = pt.rect.left + pt.rect.width * 0.72;
        const py = pt.rect.top + pt.rect.height * 0.65;
        moveCursor(px, py);
        later(() => {
          triggerRipple(px, py);
          p16.classList.remove('is-active');
          p24.classList.add('is-active');
          kpiEntryVal.textContent = '5,00 €';
          kpiEntryMeta.textContent = '24 jug. · 6 mesas';
          kpiBeVal.textContent = '15 jug.';
        }, 1500);
      }, 900);
    } else if (scene.id === 'credit') {
      later(() => {
        const pt = positionSpotlightAndCallout(scene.target, scene.calloutPos, false);
        if (!pt) return;
        const px = pt.rect.left + pt.rect.width * 0.82;
        const py = pt.rect.top + 22;
        moveCursor(px, py);
        later(() => {
          triggerRipple(px, py);
          creditRowExtra.classList.remove('hidden');
          creditPoolVal.textContent = '160,00 € (personalizado)';
          kpiCostVal.textContent = '96,00 €';
          kpiEntryVal.textContent = '9,00 €';
          kpiBeVal.textContent = '11 jug.';
          positionSpotlightAndCallout(scene.target, scene.calloutPos, false);
        }, 1700);
      }, 950);
    } else if (scene.id === 'breakeven') {
      later(() => {
        const pt = positionSpotlightAndCallout(scene.target, scene.calloutPos, false);
        if (!pt) return;
        const handleX = pt.rect.left + pt.rect.width * 0.52;
        const handleY = pt.rect.top + pt.rect.height * 0.56;
        moveCursor(handleX, handleY);
        later(() => {
          triggerRipple(handleX, handleY);
          updateTutChart(11);
          moveCursor(handleX, handleY - 26);
          kpiEntryVal.textContent = '11,00 €';
          kpiProfitVal.textContent = '104,00 €';
          kpiBeVal.textContent = '7 jug.';
        }, 1800);
        later(() => {
          updateTutChart(6);
          moveCursor(handleX, handleY + 20);
          kpiEntryVal.textContent = '6,00 €';
          kpiProfitVal.textContent = '24,00 €';
          kpiBeVal.textContent = '12 jug.';
        }, 4200);
      }, 900);
    } else if (scene.id === 'entry-mode') {
      mFixed.classList.remove('is-active');
      mEntry.classList.add('is-active');
      kpiEntryVal.textContent = '15,00 €';
      kpiCostVal.textContent = '204,00 €';
      kpiProfitVal.textContent = '36,00 €';
      later(() => {
        const pt = positionSpotlightAndCallout(scene.target, scene.calloutPos, false);
        if (pt) moveCursor(pt.x, pt.y);
      }, 900);
    } else if (scene.id === 'cards') {
      const word = 'Rhystic Study';
      later(() => {
        const pt = positionSpotlightAndCallout(scene.target, scene.calloutPos, false);
        if (pt) moveCursor(pt.x - 20, pt.y);
        for (let i = 0; i < word.length; i += 1) {
          later(() => {
            typedText.textContent = word.slice(0, i + 1);
          }, i * 160);
        }
      }, 900);
    } else if (scene.id === 'tiers') {
      kpiEntryVal.textContent = '15,00 €';
      kpiEntryMeta.textContent = 'Entrada invariante · +24 jug.';
      later(() => {
        const pt = positionSpotlightAndCallout(scene.target, scene.calloutPos, false);
        if (pt) {
          moveCursor(pt.x + 28, pt.y);
          later(() => triggerRipple(pt.x + 28, pt.y), 1400);
        }
      }, 900);
    } else if (scene.id === 'history') {
      later(() => {
        const pt = positionSpotlightAndCallout(scene.target, scene.calloutPos, false);
        if (pt) {
          moveCursor(pt.x, pt.rect.top + 26);
          later(() => {
            triggerRipple(pt.x, pt.rect.top + 26);
            saveBtn.textContent = '✓ Guardado en Historial';
          }, 1600);
        }
      }, 900);
    }
  }

  function tickProgress(duration) {
    const step = () => {
      if (!playing) return;
      const elapsed = Date.now() - sceneStartedAt;
      const pct = Math.min(100, (elapsed / duration) * 100);
      progressFill.style.width = `${pct.toFixed(1)}%`;
      if (elapsed < duration) {
        progressRaf = requestAnimationFrame(step);
      }
    };
    progressRaf = requestAnimationFrame(step);
  }

  function runScene(idx) {
    clearTimers();
    const scene = scenes[idx] || scenes[0];
    currentTargetSelector = scene.target;
    currentCalloutPos = scene.calloutPos || 'bottom';
    activeSceneDuration = Math.max(2500, Math.round(scene.duration / speed));

    calloutBadge.textContent = `Paso ${idx + 1} de ${scenes.length}`;
    calloutTitle.textContent = scene.title;
    calloutText.textContent = scene.caption;
    captionTitle.textContent = scene.title;
    captionText.textContent = scene.caption;

    chapters.querySelectorAll('.tut-chapter-btn').forEach((b, i) => {
      const act = i === idx;
      b.classList.toggle('active', act);
      b.setAttribute('aria-selected', act ? 'true' : 'false');
    });

    progressFill.style.width = '0%';
    sceneStartedAt = Date.now();

    requestAnimationFrame(() => {
      positionSpotlightAndCallout(currentTargetSelector, currentCalloutPos, true);
    });
    runSceneActions(scene);

    if (playing) {
      tickProgress(activeSceneDuration);
      const nextId = setTimeout(() => {
        currentIdx = (currentIdx + 1) % scenes.length;
        runScene(currentIdx);
      }, activeSceneDuration);
      timers.push(nextId);
    }
  }

  const syncLayout = () => {
    if (currentTargetSelector && mount.offsetParent !== null) {
      positionSpotlightAndCallout(currentTargetSelector, currentCalloutPos, false);
    }
  };
  window.addEventListener('resize', syncLayout);

  btnPrev.addEventListener('click', () => {
    currentIdx = (currentIdx - 1 + scenes.length) % scenes.length;
    playing = true;
    btnPlay.textContent = '⏸ Pausar';
    runScene(currentIdx);
  });

  btnNext.addEventListener('click', () => {
    currentIdx = (currentIdx + 1) % scenes.length;
    playing = true;
    btnPlay.textContent = '⏸ Pausar';
    runScene(currentIdx);
  });

  btnPlay.addEventListener('click', () => {
    playing = !playing;
    btnPlay.textContent = playing ? '⏸ Pausar' : '▶ Reproducir';
    if (playing) {
      runScene(currentIdx);
    } else {
      clearTimers();
    }
  });

  btnRestart.addEventListener('click', () => {
    currentIdx = 0;
    playing = true;
    btnPlay.textContent = '⏸ Pausar';
    runScene(0);
  });

  function refreshAuthMode() {
    const nextAuth = Boolean(isAuthenticatedFn?.());
    isAuthed = nextAuth;
    scenes = isAuthed ? [...GUEST_SCENES, ...AUTH_EXTRA_SCENES] : [...GUEST_SCENES];
    if (currentIdx >= scenes.length) currentIdx = 0;
    rebuildChapterButtons();
  }

  function start() {
    refreshAuthMode();
    syncCursorTheme();
    playing = true;
    btnPlay.textContent = '⏸ Pausar';
    runScene(currentIdx);
  }

  function stop() {
    playing = false;
    clearTimers();
  }

  rebuildChapterButtons();
  return { start, stop, refreshAuthMode };
}
