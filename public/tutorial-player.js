// Native Interactive Walkthrough Simulator (no video files required)
// Box-shadow cutout spotlight, non-overlapping interactive callout,
// real Red>Yellow>Green break-even chart with smooth drag animation,
// theme-matched virtual cursor, proper pause/resume, and ResizeObserver sync.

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
    if (v === undefined || v === null) continue;
    if (k === 'className') node.setAttribute('class', String(v));
    else node.setAttribute(k, String(v));
  }
  return node;
}

const GUEST_SCENES = [
  {
    id: 'mode',
    title: '1. Modo de cálculo arriba',
    caption:
      'El selector superior agrupa la calculadora en modos claros: Beneficio fijo o Premios fijos. Siempre fijo junto a los KPIs.',
    duration: 7800,
    target: '[data-tut-target="mode"]',
    calloutPos: 'bottom',
  },
  {
    id: 'attendance',
    title: '2. Asistencia y mesas',
    caption:
      'Ajusta los jugadores previstos en la barra derecha. Los KPIs de arriba se actualizan al instante y agrupan mesas de 4.',
    duration: 7800,
    target: '[data-tut-target="players"]',
    calloutPos: 'left',
  },
  {
    id: 'credit',
    title: '3. Premios en crédito de tienda',
    caption:
      'El bote es siempre el 100% de lo recaudado: si pagan 128 €, entregas 128 € en vales. Edita puestos, % y añade los que necesites.',
    duration: 8800,
    target: '[data-tut-target="credit"]',
    calloutPos: 'top',
  },
  {
    id: 'breakeven',
    title: '4. Gráfica de equilibrio',
    caption:
      'Amarillo es coste bajo la línea discontinua, rojo es pérdida y verde es ganancia. El orden visual es Rojo > Amarillo > Verde.',
    duration: 9400,
    target: '[data-tut-target="chart"]',
    calloutPos: 'top',
  },
];

const AUTH_EXTRA_SCENES = [
  {
    id: 'entry-mode',
    title: '5. Entrada fija y propuestas',
    caption:
      'Con cuenta gratuita desbloqueas el modo Entrada fija y propuestas automáticas de cartas para Commander, cEDH y formatos 1v1.',
    duration: 8400,
    target: '[data-tut-target="proposals"]',
    calloutPos: 'bottom',
  },
  {
    id: 'cards',
    title: '6. Cartas, staples y stock parado',
    caption:
      'Añade singles con precios de mercado, staples ordenados por Salt Score, sellado y sorteos para dar salida a stock parado.',
    duration: 8400,
    target: '[data-tut-target="cards"]',
    calloutPos: 'top',
  },
  {
    id: 'tiers',
    title: '7. Tramos colapsables',
    caption:
      'Crea tramos por asistencia y colapsa cada bloque cuando quieras. La entrada base no cambia y ves si cada escalón se cubre.',
    duration: 8600,
    target: '[data-tut-target="tiers"]',
    calloutPos: 'top',
  },
  {
    id: 'history',
    title: '8. Guardar y Reiniciar abajo',
    caption:
      'Al final de la barra lateral tienes Guardar torneo y Reiniciar. Tu historial se guarda privado para analizar tu evolución.',
    duration: 8200,
    target: '[data-tut-target="save"]',
    calloutPos: 'left',
  },
];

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
  let dragRaf = null;
  let sceneStartedAt = 0;
  let elapsedBeforePause = 0;
  let activeSceneDuration = GUEST_SCENES[0].duration;
  let currentTargetSelector = null;
  let currentCalloutPos = 'bottom';
  let actionsStartedForScene = -1;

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
      elapsedBeforePause = 0;
      if (playing) runScene(currentIdx, { resetElapsed: true });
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

  // Top mode bar + 80% asymmetric KPI dock (mirrors real app)
  const dock = el('div', { className: 'tut-kpi-dock' });
  const modeSwitcher = el('div', { className: 'tut-mode-bar', 'data-tut-target': 'mode' });
  const mEntry = el('span', { className: 'tut-mode-pill tut-auth-only' }, 'Entrada fija');
  const mFixed = el('span', { className: 'tut-mode-pill is-active' }, 'Beneficio fijo');
  const mPct = el('span', { className: 'tut-mode-pill' }, 'Premios fijos');
  modeSwitcher.append(mEntry, mFixed, mPct);

  const kpiStrip = el('div', { className: 'tut-kpi-strip' });
  const kpiEntryVal = el('strong', { className: 'tut-kpi-val' }, '8,00 €');
  const kpiEntryMeta = el('span', { className: 'tut-kpi-meta' }, '16 jug. · 4 mesas');
  const kpiCostVal = el('strong', { className: 'tut-kpi-val' }, '76,80 €');
  const kpiProfitVal = el('strong', { className: 'tut-kpi-val' }, '51,20 €');
  const kpiBeVal = el('strong', { className: 'tut-kpi-val' }, '10 jug.');

  const mkKpi = (label, valNode, meta, isHero = false) => {
    const cell = el('div', { className: `tut-kpi-cell${isHero ? ' is-hero' : ''}` });
    cell.append(el('span', { className: 'tut-kpi-lbl' }, label), valNode, el('span', { className: 'tut-kpi-meta' }, meta));
    return cell;
  };
  const kpiEntryCell = el('div', { className: 'tut-kpi-cell is-hero' });
  kpiEntryCell.append(el('span', { className: 'tut-kpi-lbl' }, 'Entrada por jugador'), kpiEntryVal, kpiEntryMeta);
  kpiStrip.append(
    kpiEntryCell,
    mkKpi('Coste premios', kpiCostVal, 'PVP = 100% recaudado'),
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
  propCard.appendChild(el('div', { className: 'tut-card-title' }, 'Propuestas automáticas · Commander, cEDH & 1v1'));
  const propRow = el('div', { className: 'tut-chip-row' });
  const propChip = el('span', { className: 'tut-chip is-active' }, '85% bote');
  propRow.append(
    propChip,
    el('span', { className: 'tut-chip' }, 'Commander equilibrada'),
    el('span', { className: 'tut-chip' }, 'cEDH Mesa Final')
  );
  propCard.appendChild(propRow);

  // Credit prizes card (100% recaudado model)
  const creditCard = el('div', { className: 'tut-card', 'data-tut-target': 'credit' });
  const creditHead = el('div', { className: 'tut-card-head' });
  const creditAddBtn = el('span', { className: 'tut-chip is-active' }, '+ Añadir puesto');
  creditHead.append(el('span', { className: 'tut-card-title' }, '▾ Premios en crédito de tienda'), creditAddBtn);
  const creditPool = el('div', { className: 'tut-fake-input' }, 'Bote 100% recaudado: ');
  const creditPoolVal = el('span', { className: 'tut-typed' }, '128,00 € en vales');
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
  for (let v = 0; v <= cYMax; v += 70) {
    const yy = cyOf(v);
    chartSvg.appendChild(svgEl('line', { x1: CM.left, x2: CW - CM.right, y1: yy, y2: yy, className: 'chart-grid-line' }));
    const t = svgEl('text', { x: CM.left - 6, y: yy + 3.5, className: 'chart-tick', 'text-anchor': 'end' });
    t.textContent = `${v} €`;
    chartSvg.appendChild(t);
  }
  for (let n = 0; n <= cMaxN; n += 8) {
    const t = svgEl('text', { x: cxOf(n), y: CH - 10, className: 'chart-tick', 'text-anchor': 'middle' });
    t.textContent = String(n);
    chartSvg.appendChild(t);
  }

  const tutSegments = [
    { x0: 0, x1: 24, cost: 72 },
    { x0: 24, x1: 32, cost: 128 },
  ];
  const tutCostAt = (n) => (n >= 24 ? 128 : 72);
  const tutAreas = svgEl('g', { className: 'tut-areas' });
  const costPathD = `M${cxOf(0)},${cyOf(72)} L${cxOf(24)},${cyOf(72)} L${cxOf(24)},${cyOf(128)} L${cxOf(32)},${cyOf(128)}`;
  const costLine = svgEl('path', { d: costPathD, fill: 'none', className: 'chart-line-cost' });
  const tierLine = svgEl('line', { x1: cxOf(24), x2: cxOf(24), y1: CM.top, y2: cyOf(0), className: 'chart-tier-line' });
  const tierTxt = svgEl('text', { x: cxOf(24) + 3, y: CM.top + 10, className: 'chart-tier-label' });
  tierTxt.textContent = '+24j';
  const revLine = svgEl('line', { x1: cxOf(0), y1: cyOf(0), x2: cxOf(32), y2: cyOf(256), className: 'chart-line-rev-current' });
  const beDot = svgEl('circle', { cx: cxOf(9), cy: cyOf(72), r: 4.5, className: 'chart-dot-current' });
  const beLbl = svgEl('text', { x: cxOf(9) + 6, y: cyOf(72) - 8, className: 'chart-be-label' });
  beLbl.textContent = '9 jug.';
  const revHandle = svgEl('circle', { cx: cxOf(16), cy: cyOf(128), r: 7, className: 'chart-slope-handle' });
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
    profitPolys.forEach((p) => tutAreas.appendChild(svgEl('polygon', { points: p, className: 'chart-area-profit' })));
    costPolys.forEach((p) => tutAreas.appendChild(svgEl('polygon', { points: p, className: 'chart-area-cost' })));
    lossPolys.forEach((p) => tutAreas.appendChild(svgEl('polygon', { points: p, className: 'chart-area-loss' })));

    revLine.setAttribute('y2', String(cyOf(Math.min(cYMax, fee * cMaxN))));
    if (fee * cMaxN > cYMax) {
      revLine.setAttribute('x2', String(cxOf(cYMax / fee)));
    } else {
      revLine.setAttribute('x2', String(cxOf(cMaxN)));
    }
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
  cardsCard.appendChild(el('div', { className: 'tut-card-title' }, 'Añadir premios · Cartas, Salt y stock parado'));
  const searchBar = el('div', { className: 'tut-fake-input' }, 'Buscar carta: ');
  const typedText = el('span', { className: 'tut-typed' }, '');
  searchBar.appendChild(typedText);
  const searchBadge = el('div', { className: 'tut-mini-row' });
  searchBadge.append(el('span', {}, 'Rhystic Study · WOT'), el('span', { className: 'badge badge-salt' }, 'Salt 2,82'), el('strong', {}, '38,00 €'));
  cardsCard.append(searchBar, searchBadge);

  const tiersCard = el('div', { className: 'tut-card tut-auth-only', 'data-tut-target': 'tiers' });
  tiersCard.appendChild(el('div', { className: 'tut-card-title' }, '▾ Premios por tramos'));
  const tierChips = el('div', { className: 'tut-chip-row' });
  const tierChip = el('span', { className: 'tut-chip is-active' }, '▾ Base (16 jug.) · 8,00 €');
  tierChips.append(tierChip, el('span', { className: 'tut-chip' }, '▸ ≥24 jug. · Cubierto'));
  tiersCard.appendChild(tierChips);

  simMain.append(propCard, creditCard, chartCard, cardsCard, tiersCard);

  // Right sidebar inside simulation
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
  const marginVal = el('div', { className: 'tut-fake-input' }, 'Beneficio: 51 €');
  paramsCard.appendChild(marginVal);

  const breakdownCard = el('div', { className: 'tut-card' });
  breakdownCard.appendChild(el('div', { className: 'tut-card-title' }, 'Desglose económico'));
  const brTrack = el('div', { className: 'bar-track' });
  brTrack.append(
    el('div', { className: 'bar-seg bar-prizes', style: 'width:60%' }),
    el('div', { className: 'bar-seg bar-profit', style: 'width:40%' })
  );
  breakdownCard.appendChild(brTrack);

  const saveCard = el('div', { className: 'tut-card tut-auth-only', 'data-tut-target': 'save' });
  const saveBtn = el('span', { className: 'tut-fake-btn' }, 'Guardar torneo');
  const resetBtn = el('span', { className: 'tut-fake-btn is-sec' }, 'Reiniciar');
  saveCard.append(saveBtn, resetBtn);

  simSide.append(playersCard, paramsCard, breakdownCard, saveCard);
  simBody.append(simMain, simSide);
  canvas.append(dock, simBody);

  // Box-shadow cutout spotlight + interactive non-overlapping callout + ripple + themed cursor
  const spotlight = el('div', { className: 'tut-spotlight hidden', 'aria-hidden': 'true' });

  const callout = el('div', { className: 'tut-callout hidden', role: 'status', 'aria-live': 'polite' });
  const calloutHead = el('div', { className: 'tut-callout-head' });
  const calloutBadge = el('span', { className: 'badge badge-leverage' }, '');
  const calloutNav = el('div', { className: 'tut-callout-nav' });
  const coPrev = el('button', { type: 'button', className: 'tut-co-btn', 'aria-label': 'Anterior' }, '←');
  const coNext = el('button', { type: 'button', className: 'tut-co-btn', 'aria-label': 'Siguiente' }, '→');
  calloutNav.append(coPrev, coNext);
  calloutHead.append(calloutBadge, calloutNav);
  const calloutTitle = el('strong', { className: 'tut-callout-title' }, '');
  const calloutText = el('p', { className: 'tut-callout-text' }, '');
  callout.append(calloutHead, calloutTitle, calloutText);

  const ripple = el('div', { className: 'tut-ripple hidden', 'aria-hidden': 'true' });
  const cursor = el('div', { className: 'tut-cursor hidden', 'aria-hidden': 'true' });
  const cursorSvg = svgEl('svg', { viewBox: '0 0 24 24', width: '26', height: '26' });
  const cursorPath = svgEl('path', { d: 'M2 2l6 19 4-8 9-3L2 2z', 'stroke-width': '1.5', 'stroke-linejoin': 'miter' });
  cursorSvg.appendChild(cursorPath);
  cursor.appendChild(cursorSvg);

  canvas.append(spotlight, callout, ripple, cursor);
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

  function relBox(node) {
    if (!node) return null;
    const cRect = canvas.getBoundingClientRect();
    const nRect = node.getBoundingClientRect();
    if (nRect.width === 0 && nRect.height === 0) return null;
    return {
      left: nRect.left - cRect.left,
      top: nRect.top - cRect.top,
      width: nRect.width,
      height: nRect.height,
    };
  }

  function centerOf(node) {
    const b = relBox(node);
    if (!b) return null;
    return { x: b.left + b.width / 2, y: b.top + b.height / 2, box: b };
  }

  function clearTimers() {
    for (const id of timers) clearTimeout(id);
    timers = [];
    if (progressRaf) {
      cancelAnimationFrame(progressRaf);
      progressRaf = null;
    }
    if (dragRaf) {
      cancelAnimationFrame(dragRaf);
      dragRaf = null;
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
        elapsedBeforePause = 0;
        runScene(currentIdx, { resetElapsed: true });
      });
      chapters.appendChild(btn);
    });
    modeBadge.textContent = isAuthed ? 'Modo completo' : 'Modo sin registro';
    mount.querySelectorAll('.tut-auth-only').forEach((node) => {
      node.classList.toggle('hidden', !isAuthed);
    });
  }

  function rectsOverlap(a, b) {
    return a.left < b.left + b.width && a.left + a.width > b.left && a.top < b.top + b.height && a.top + a.height > b.top;
  }

  function positionSpotlightAndCallout(selector, preferredPos = 'bottom', scrollIntoView = false) {
    const target = selector ? canvas.querySelector(selector) : null;
    const r = relBox(target);
    if (!target || !r) {
      spotlight.classList.add('hidden');
      callout.classList.add('hidden');
      return null;
    }

    const cW = canvas.clientWidth || 700;
    const cH = canvas.scrollHeight || 760;
    const pad = 6;
    const x = Math.max(2, r.left - pad);
    const y = Math.max(2, r.top - pad);
    const w = Math.min(cW - x - 2, r.width + pad * 2);
    const h = r.height + pad * 2;
    const spotRect = { left: x, top: y, width: w, height: h };

    spotlight.style.left = `${x}px`;
    spotlight.style.top = `${y}px`;
    spotlight.style.width = `${w}px`;
    spotlight.style.height = `${h}px`;
    spotlight.classList.remove('hidden');

    // Measure actual callout dimensions before placing
    const coW = Math.min(300, Math.max(220, cW - 28));
    callout.style.width = `${coW}px`;
    callout.classList.remove('hidden');
    const coH = callout.offsetHeight || 110;
    const gap = 14;
    const margin = 12;

    const candidates = {
      bottom: { left: Math.max(margin, Math.min(cW - coW - margin, x + w / 2 - coW / 2)), top: y + h + gap },
      top: { left: Math.max(margin, Math.min(cW - coW - margin, x + w / 2 - coW / 2)), top: y - coH - gap },
      left: { left: x - coW - gap, top: Math.max(margin, Math.min(cH - coH - margin, y + h / 2 - coH / 2)) },
      right: { left: x + w + gap, top: Math.max(margin, Math.min(cH - coH - margin, y + h / 2 - coH / 2)) },
    };

    const order = [preferredPos, 'bottom', 'top', 'left', 'right'].filter((p, i, arr) => arr.indexOf(p) === i);
    let chosen = null;
    for (const pos of order) {
      const c = candidates[pos];
      if (!c) continue;
      const box = { left: c.left, top: c.top, width: coW, height: coH };
      const inBounds = box.left >= margin && box.top >= margin && box.left + box.width <= cW - margin && box.top + box.height <= cH - margin;
      if (inBounds && !rectsOverlap(box, spotRect)) {
        chosen = c;
        break;
      }
    }
    if (!chosen) {
      chosen = {
        left: Math.max(margin, Math.min(cW - coW - margin, x)),
        top: Math.max(margin, Math.min(cH - coH - margin, y + h + gap <= cH - coH - margin ? y + h + gap : y - coH - gap)),
      };
    }

    callout.style.left = `${Math.round(chosen.left)}px`;
    callout.style.top = `${Math.round(chosen.top)}px`;

    if (scrollIntoView) {
      const vpH = viewport.clientHeight || 470;
      const topMost = Math.min(y, chosen.top);
      const bottomMost = Math.max(y + h, chosen.top + coH);
      const centerTarget = (topMost + bottomMost) / 2 - vpH / 2;
      viewport.scrollTo({ top: Math.max(0, centerTarget), behavior: 'smooth' });
    }

    return spotRect;
  }

  function moveCursor(x, y, instant = false) {
    cursor.classList.remove('hidden');
    if (instant) {
      cursor.style.transition = 'none';
      cursor.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
      void cursor.offsetWidth;
      cursor.style.transition = '';
    } else {
      cursor.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
    }
  }

  function triggerRipple(x, y) {
    ripple.style.left = `${Math.round(x)}px`;
    ripple.style.top = `${Math.round(y)}px`;
    ripple.classList.remove('hidden', 'is-anim');
    void ripple.offsetWidth;
    ripple.classList.add('is-anim');
  }

  function clickElement(node) {
    const pt = centerOf(node);
    if (!pt) return null;
    moveCursor(pt.x, pt.y);
    return pt;
  }

  function resetSimVisuals() {
    p12.classList.remove('is-active');
    p16.classList.add('is-active');
    p24.classList.remove('is-active');
    mFixed.classList.add('is-active');
    mPct.classList.remove('is-active');
    mEntry.classList.remove('is-active');
    creditPoolVal.textContent = '128,00 € en vales';
    creditRowExtra.classList.add('hidden');
    kpiEntryVal.textContent = '8,00 €';
    kpiEntryMeta.textContent = '16 jug. · 4 mesas';
    kpiCostVal.textContent = '76,80 €';
    kpiProfitVal.textContent = '51,20 €';
    kpiBeVal.textContent = '10 jug.';
    marginVal.textContent = 'Beneficio: 51 €';
    typedText.textContent = '';
    saveBtn.textContent = 'Guardar torneo';
    updateTutChart(8);
  }

  function animateChartDrag(keyframes) {
    const startTs = performance.now();
    const totalMs = Math.max(1200, Math.round(5200 / speed));
    const step = (now) => {
      if (!playing) return;
      const t = Math.min(1, (now - startTs) / totalMs);
      const segCount = keyframes.length - 1;
      const scaled = t * segCount;
      const segIdx = Math.min(segCount - 1, Math.floor(scaled));
      const localT = scaled - segIdx;
      const ease = localT < 0.5 ? 2 * localT * localT : 1 - Math.pow(-2 * localT + 2, 2) / 2;
      const fee = keyframes[segIdx] + (keyframes[segIdx + 1] - keyframes[segIdx]) * ease;
      updateTutChart(fee);
      const pt = centerOf(revHandle);
      if (pt) moveCursor(pt.x, pt.y, true);
      kpiEntryVal.textContent = `${fee.toFixed(2).replace('.', ',')} €`;
      kpiProfitVal.textContent = `${(fee * 16 - 72).toFixed(2).replace('.', ',')} €`;
      kpiBeVal.textContent = `${Math.max(1, Math.min(32, Math.ceil(72 / Math.max(0.5, fee))))} jug.`;
      if (t < 1) {
        dragRaf = requestAnimationFrame(step);
      }
    };
    dragRaf = requestAnimationFrame(step);
  }

  function runSceneActions(scene) {
    resetSimVisuals();

    if (scene.id === 'mode') {
      later(() => {
        const pt = clickElement(mPct);
        if (!pt) return;
        later(() => {
          triggerRipple(pt.x, pt.y);
          mFixed.classList.remove('is-active');
          mPct.classList.add('is-active');
          marginVal.textContent = 'Premios fijos · margen/premio';
          kpiEntryVal.textContent = '7,00 €';
          kpiProfitVal.textContent = '44,80 €';
        }, 1200);
      }, 900);
    } else if (scene.id === 'attendance') {
      later(() => {
        const pt = clickElement(p24);
        if (!pt) return;
        later(() => {
          triggerRipple(pt.x, pt.y);
          p16.classList.remove('is-active');
          p24.classList.add('is-active');
          kpiEntryVal.textContent = '5,50 €';
          kpiEntryMeta.textContent = '24 jug. · 6 mesas';
          kpiBeVal.textContent = '14 jug.';
        }, 1200);
      }, 900);
    } else if (scene.id === 'credit') {
      later(() => {
        const pt = clickElement(creditAddBtn);
        if (!pt) return;
        later(() => {
          triggerRipple(pt.x, pt.y);
          creditRowExtra.classList.remove('hidden');
          creditPoolVal.textContent = '160,00 € en vales (100% recaudado)';
          kpiCostVal.textContent = '96,00 €';
          kpiEntryVal.textContent = '10,00 €';
          kpiBeVal.textContent = '10 jug.';
          positionSpotlightAndCallout(scene.target, scene.calloutPos, false);
        }, 1300);
      }, 950);
    } else if (scene.id === 'breakeven') {
      later(() => {
        const pt = clickElement(revHandle);
        if (!pt) return;
        later(() => {
          triggerRipple(pt.x, pt.y);
          animateChartDrag([8, 11.5, 6.2, 9.5]);
        }, 1100);
      }, 900);
    } else if (scene.id === 'entry-mode') {
      mFixed.classList.remove('is-active');
      mEntry.classList.add('is-active');
      kpiEntryVal.textContent = '15,00 €';
      kpiCostVal.textContent = '204,00 €';
      kpiProfitVal.textContent = '36,00 €';
      later(() => {
        clickElement(propChip);
      }, 900);
    } else if (scene.id === 'cards') {
      const word = 'Rhystic Study';
      later(() => {
        const pt = clickElement(searchBar);
        if (pt) {
          for (let i = 0; i < word.length; i += 1) {
            later(() => {
              typedText.textContent = word.slice(0, i + 1);
            }, i * 140);
          }
        }
      }, 900);
    } else if (scene.id === 'tiers') {
      kpiEntryVal.textContent = '15,00 €';
      kpiEntryMeta.textContent = 'Entrada invariante · +24 jug.';
      later(() => {
        const pt = clickElement(tierChip);
        if (pt) later(() => triggerRipple(pt.x, pt.y), 1200);
      }, 900);
    } else if (scene.id === 'history') {
      later(() => {
        const pt = clickElement(saveBtn);
        if (pt) {
          later(() => {
            triggerRipple(pt.x, pt.y);
            saveBtn.textContent = '✓ Guardado en Historial';
          }, 1200);
        }
      }, 900);
    }
  }

  function tickProgress(duration) {
    const step = () => {
      if (!playing) return;
      const elapsed = elapsedBeforePause + (Date.now() - sceneStartedAt);
      const pct = Math.min(100, (elapsed / duration) * 100);
      progressFill.style.width = `${pct.toFixed(1)}%`;
      if (elapsed < duration) {
        progressRaf = requestAnimationFrame(step);
      }
    };
    progressRaf = requestAnimationFrame(step);
  }

  function runScene(idx, { resetElapsed = true } = {}) {
    clearTimers();
    const scene = scenes[idx] || scenes[0];
    currentTargetSelector = scene.target;
    currentCalloutPos = scene.calloutPos || 'bottom';
    activeSceneDuration = Math.max(2500, Math.round(scene.duration / speed));

    if (resetElapsed) {
      elapsedBeforePause = 0;
      progressFill.style.width = '0%';
    }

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

    sceneStartedAt = Date.now();

    requestAnimationFrame(() => {
      positionSpotlightAndCallout(currentTargetSelector, currentCalloutPos, resetElapsed);
    });

    if (resetElapsed || actionsStartedForScene !== idx) {
      actionsStartedForScene = idx;
      runSceneActions(scene);
    }

    if (playing) {
      const remaining = Math.max(250, activeSceneDuration - elapsedBeforePause);
      tickProgress(activeSceneDuration);
      const nextId = setTimeout(() => {
        elapsedBeforePause = 0;
        currentIdx = (currentIdx + 1) % scenes.length;
        runScene(currentIdx, { resetElapsed: true });
      }, remaining);
      timers.push(nextId);
    }
  }

  const syncLayout = () => {
    if (currentTargetSelector && mount.offsetParent !== null) {
      positionSpotlightAndCallout(currentTargetSelector, currentCalloutPos, false);
    }
  };
  window.addEventListener('resize', syncLayout);
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(syncLayout);
    ro.observe(canvas);
  }

  const goPrev = () => {
    currentIdx = (currentIdx - 1 + scenes.length) % scenes.length;
    playing = true;
    btnPlay.textContent = '⏸ Pausar';
    runScene(currentIdx, { resetElapsed: true });
  };
  const goNext = () => {
    currentIdx = (currentIdx + 1) % scenes.length;
    playing = true;
    btnPlay.textContent = '⏸ Pausar';
    runScene(currentIdx, { resetElapsed: true });
  };

  btnPrev.addEventListener('click', goPrev);
  coPrev.addEventListener('click', goPrev);
  btnNext.addEventListener('click', goNext);
  coNext.addEventListener('click', goNext);

  btnPlay.addEventListener('click', () => {
    if (playing) {
      elapsedBeforePause = Math.min(activeSceneDuration, elapsedBeforePause + (Date.now() - sceneStartedAt));
      playing = false;
      btnPlay.textContent = '▶ Reproducir';
      clearTimers();
    } else {
      playing = true;
      btnPlay.textContent = '⏸ Pausar';
      if (elapsedBeforePause >= activeSceneDuration - 200) {
        elapsedBeforePause = 0;
        runScene(currentIdx, { resetElapsed: true });
      } else {
        runScene(currentIdx, { resetElapsed: false });
      }
    }
  });

  btnRestart.addEventListener('click', () => {
    currentIdx = 0;
    playing = true;
    btnPlay.textContent = '⏸ Pausar';
    runScene(0, { resetElapsed: true });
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
    runScene(currentIdx, { resetElapsed: true });
    // Re-sync after #view-tutorial's 240ms viewEnter animation finishes
    later(syncLayout, 300);
  }

  function stop() {
    playing = false;
    clearTimers();
  }

  rebuildChapterButtons();
  return { start, stop, refreshAuthMode };
}
