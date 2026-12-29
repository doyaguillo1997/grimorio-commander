// Native Interactive Walkthrough Simulator (no video files required)
// Drives a live simulated Commander Calc interface with animated cursor,
// spotlight ring, click ripples, typing, scrolling, and live KPI updates.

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
    node.setAttribute(k, String(v));
  }
  return node;
}

const GUEST_SCENES = [
  {
    id: 'attendance',
    title: '1. Asistencia y mesas',
    caption: 'Selecciona los jugadores previstos. El sistema agrupa automáticamente las mesas de 4.',
    duration: 3800,
    target: '[data-tut-target="players"]',
    scrollTop: 0,
  },
  {
    id: 'margin',
    title: '2. Beneficio fijo y % Margen',
    caption: 'Elige cuánto quieres ganar por evento (importe fijo o porcentaje) y añade tus gastos fijos.',
    duration: 4200,
    target: '[data-tut-target="mode"]',
    scrollTop: 0,
  },
  {
    id: 'credit',
    title: '3. Reparto en crédito',
    caption: 'Define el bote en crédito PVP y tu margen de tienda: un vale de 120 € al 40% solo cuesta 72 € reales.',
    duration: 4600,
    target: '[data-tut-target="credit"]',
    scrollTop: 150,
  },
  {
    id: 'breakeven',
    title: '4. Punto de equilibrio',
    caption: 'Observa la curva de ingresos azul/carmesí frente al coste. Ajusta la pendiente y comprueba la entrada ideal arriba.',
    duration: 4600,
    target: '[data-tut-target="chart"]',
    scrollTop: 310,
  },
];

const AUTH_EXTRA_SCENES = [
  {
    id: 'entry-mode',
    title: '5. Entrada fija y propuestas',
    caption: 'Con cuenta desbloqueas el modo Entrada fija y 5 propuestas automáticas Commander y cEDH (+20% RL/≤2003).',
    duration: 4600,
    target: '[data-tut-target="proposals"]',
    scrollTop: 220,
  },
  {
    id: 'cards',
    title: '6. Cartas y stock parado',
    caption: 'Añade singles con precios reales de mercado, sellado de distribuidor y artículos de sorteo para liberar stock.',
    duration: 4400,
    target: '[data-tut-target="cards"]',
    scrollTop: 420,
  },
  {
    id: 'tiers',
    title: '7. Tramos por asistencia',
    caption: 'Añade tramos (+24, +32 jug.). La entrada base NO cambia y cada tramo verifica su cobertura incremental.',
    duration: 4400,
    target: '[data-tut-target="tiers"]',
    scrollTop: 560,
  },
  {
    id: 'history',
    title: '8. Simulador cEDH e Historial',
    caption: 'Guarda tus torneos de forma privada por usuario para revisar evolución, asistencia media y consejos en Analítica.',
    duration: 4600,
    target: '[data-tut-target="save"]',
    scrollTop: 0,
  },
];

export function createTutorialPlayer({ isAuthenticatedFn, onGoCalculator, onOpenRegister } = {}) {
  const mount = document.getElementById('tutorial-player-mount');
  if (!mount) {
    return { start() {}, stop() {}, refreshAuthMode() {} };
  }

  let isAuthed = Boolean(isAuthenticatedFn?.());
  let scenes = isAuthed ? [...GUEST_SCENES, ...AUTH_EXTRA_SCENES] : [...GUEST_SCENES];
  let currentIdx = 0;
  let playing = false;
  let timers = [];
  let progressRaf = null;
  let sceneStartedAt = 0;

  // Build player chrome
  mount.textContent = '';
  const root = el('div', { className: 'tut-player surface-card' });

  const toolbar = el('div', { className: 'tut-toolbar' });
  const leftCtrls = el('div', { className: 'tut-ctrls' });
  const btnPlay = el('button', { type: 'button', className: 'mac-btn mac-btn-primary mac-btn-sm' }, '⏸ Pausar');
  const btnRestart = el('button', { type: 'button', className: 'mac-btn mac-btn-secondary mac-btn-sm' }, '↺ Reiniciar');
  const modeBadge = el('span', { className: 'badge badge-leverage' }, '');
  leftCtrls.append(btnPlay, btnRestart, modeBadge);

  const rightCtrls = el('div', { className: 'tut-ctrls' });
  const btnGoCalc = el('button', { type: 'button', className: 'mac-btn mac-btn-secondary mac-btn-sm' }, 'Ir a la calculadora');
  btnGoCalc.addEventListener('click', () => {
    stop();
    onGoCalculator?.();
  });
  rightCtrls.append(btnGoCalc);
  toolbar.append(leftCtrls, rightCtrls);

  const chapters = el('div', { className: 'tut-chapters', role: 'tablist', 'aria-label': 'Capítulos del tutorial' });
  const progressTrack = el('div', { className: 'tut-progress-track' });
  const progressFill = el('div', { className: 'tut-progress-fill' });
  progressTrack.appendChild(progressFill);

  // Simulated browser window stage
  const stage = el('div', { className: 'tut-stage' });
  const viewport = el('div', { className: 'tut-viewport' });
  const canvas = el('div', { className: 'tut-canvas' });

  // Sticky mini 80% asymmetric KPI dock inside simulation
  const kpiDock = el('div', { className: 'tut-kpi-dock' });
  const kpiStrip = el('div', { className: 'tut-kpi-strip' });
  const kpiEntryVal = el('strong', { className: 'tut-kpi-val' }, '8,00 €');
  const kpiCostVal = el('strong', { className: 'tut-kpi-val' }, '72,00 €');
  const kpiProfitVal = el('strong', { className: 'tut-kpi-val' }, '56,00 €');
  const kpiBeVal = el('strong', { className: 'tut-kpi-val' }, '9 jug.');

  const mkKpi = (label, valNode, meta, isHero = false) => {
    const cell = el('div', { className: `tut-kpi-cell${isHero ? ' is-hero' : ''}` });
    cell.append(el('span', { className: 'tut-kpi-lbl' }, label), valNode, el('span', { className: 'tut-kpi-meta' }, meta));
    return cell;
  };
  const kpiEntryMeta = el('span', { className: 'tut-kpi-meta' }, '16 jug. · 4 mesas');
  const kpiEntryCell = el('div', { className: 'tut-kpi-cell is-hero' });
  kpiEntryCell.append(el('span', { className: 'tut-kpi-lbl' }, 'Entrada por jugador'), kpiEntryVal, kpiEntryMeta);
  kpiStrip.append(
    kpiEntryCell,
    mkKpi('Coste premios', kpiCostVal, 'PVP: 120,00 €'),
    mkKpi('Beneficio neto', kpiProfitVal, 'Margen real'),
    mkKpi('Equilibrio', kpiBeVal, 'Mínimo para cubrir')
  );
  kpiDock.appendChild(kpiStrip);

  // Simulated inner layout (left cards + right sidebar mirroring the real app)
  const simBody = el('div', { className: 'tut-sim-body' });
  const simMain = el('div', { className: 'tut-sim-main' });
  const simSide = el('div', { className: 'tut-sim-side' });

  // Card 1: Credit calculator
  const creditCard = el('div', { className: 'tut-card', 'data-tut-target': 'credit' });
  creditCard.appendChild(el('div', { className: 'tut-card-title' }, 'Premios en crédito de tienda'));
  const creditChips = el('div', { className: 'tut-chip-row' });
  const chip60 = el('span', { className: 'tut-chip' }, '60 €');
  const chip120 = el('span', { className: 'tut-chip is-active' }, '120 €');
  const chip160 = el('span', { className: 'tut-chip' }, '160 €');
  creditChips.append(chip60, chip120, chip160);
  const creditNote = el('div', { className: 'tut-mini-table' });
  const creditRow1 = el('div', { className: 'tut-mini-row' });
  creditRow1.append(el('span', {}, '1º · Top 1'), el('strong', {}, '54 € PVP (32,40 € coste)'));
  const creditRow2 = el('div', { className: 'tut-mini-row' });
  creditRow2.append(el('span', {}, '2º · Finalista'), el('strong', {}, '30 € PVP (18,00 € coste)'));
  const creditRow3 = el('div', { className: 'tut-mini-row' });
  creditRow3.append(el('span', {}, '3º-4º · Top 4'), el('strong', {}, '18 € PVP × 2'));
  creditNote.append(creditRow1, creditRow2, creditRow3);
  creditCard.append(creditChips, creditNote);

  // Card 2: Break-even SVG chart
  const chartCard = el('div', { className: 'tut-card', 'data-tut-target': 'chart' });
  chartCard.appendChild(el('div', { className: 'tut-card-title' }, 'Punto de equilibrio interactivo'));
  const chartSvg = svgEl('svg', { viewBox: '0 0 420 140', className: 'tut-svg' });
  chartSvg.appendChild(svgEl('line', { x1: 24, y1: 118, x2: 400, y2: 118, className: 'tut-axis' }));
  chartSvg.appendChild(svgEl('line', { x1: 24, y1: 18, x2: 24, y2: 118, className: 'tut-axis' }));
  chartSvg.appendChild(svgEl('line', { x1: 24, y1: 72, x2: 400, y2: 72, className: 'tut-cost-line' }));
  const revLine = svgEl('line', { x1: 24, y1: 118, x2: 390, y2: 28, className: 'tut-rev-line' });
  const revHandle = svgEl('circle', { cx: 210, cy: 72, r: 6.5, className: 'tut-handle' });
  chartSvg.append(revLine, revHandle);
  chartCard.appendChild(chartSvg);

  // Auth-only simulated cards
  const propCard = el('div', { className: 'tut-card tut-auth-only', 'data-tut-target': 'proposals' });
  propCard.appendChild(el('div', { className: 'tut-card-title' }, 'Propuestas automáticas · Commander & cEDH'));
  const propRow = el('div', { className: 'tut-chip-row' });
  propRow.append(
    el('span', { className: 'tut-chip is-active' }, '85% bote'),
    el('span', { className: 'tut-chip' }, 'Commander Balanced'),
    el('span', { className: 'tut-chip' }, 'cEDH Mesa Final')
  );
  propCard.appendChild(propRow);

  const cardsCard = el('div', { className: 'tut-card tut-auth-only', 'data-tut-target': 'cards' });
  cardsCard.appendChild(el('div', { className: 'tut-card-title' }, 'Añadir premios · Cartas y stock parado'));
  const searchBar = el('div', { className: 'tut-fake-input' }, 'Buscar carta: ');
  const typedText = el('span', { className: 'tut-typed' }, '');
  searchBar.appendChild(typedText);
  const searchBadge = el('div', { className: 'tut-mini-row' });
  searchBadge.append(el('span', {}, 'Rhystic Study · WOT'), el('strong', {}, '38,00 € · Añadida'));
  cardsCard.append(searchBar, searchBadge);

  const tiersCard = el('div', { className: 'tut-card tut-auth-only', 'data-tut-target': 'tiers' });
  tiersCard.appendChild(el('div', { className: 'tut-card-title' }, 'Premios por tramos (entrada invariante)'));
  const tierChips = el('div', { className: 'tut-chip-row' });
  tierChips.append(
    el('span', { className: 'tut-chip is-active' }, 'Base (16 jug.) · 8,00 €'),
    el('span', { className: 'tut-chip' }, '+32 jug. · Cubierto ✓')
  );
  tiersCard.appendChild(tierChips);

  simMain.append(creditCard, chartCard, propCard, cardsCard, tiersCard);

  // Right sidebar inside simulation
  const saveCard = el('div', { className: 'tut-card tut-auth-only', 'data-tut-target': 'save' });
  const saveBtn = el('span', { className: 'tut-fake-btn' }, 'Guardar torneo');
  saveCard.appendChild(saveBtn);

  const playersCard = el('div', { className: 'tut-card', 'data-tut-target': 'players' });
  playersCard.appendChild(el('div', { className: 'tut-card-title' }, 'Asistencia prevista'));
  const playerChipRow = el('div', { className: 'tut-chip-row' });
  const p12 = el('span', { className: 'tut-chip' }, '12');
  const p16 = el('span', { className: 'tut-chip is-active' }, '16');
  const p24 = el('span', { className: 'tut-chip' }, '24');
  playerChipRow.append(p12, p16, p24);
  playersCard.appendChild(playerChipRow);

  const modeCard = el('div', { className: 'tut-card', 'data-tut-target': 'mode' });
  modeCard.appendChild(el('div', { className: 'tut-card-title' }, 'Modo de cálculo'));
  const modeRow = el('div', { className: 'tut-chip-row' });
  const mFixed = el('span', { className: 'tut-chip is-active' }, 'Fijo (€)');
  const mPct = el('span', { className: 'tut-chip' }, '% Margen');
  const mEntry = el('span', { className: 'tut-chip tut-auth-only' }, 'Entrada');
  modeRow.append(mFixed, mPct, mEntry);
  const marginVal = el('div', { className: 'tut-fake-input' }, 'Objetivo: 48 €');
  modeCard.append(modeRow, marginVal);

  simSide.append(saveCard, playersCard, modeCard);
  simBody.append(simMain, simSide);
  canvas.append(kpiDock, simBody);

  // Overlays inside stage (spotlight, click ripple, virtual cursor)
  const spotlight = el('div', { className: 'tut-spotlight hidden' });
  const ripple = el('div', { className: 'tut-ripple hidden' });
  const cursor = el('div', { className: 'tut-cursor hidden', 'aria-hidden': 'true' });
  const cursorSvg = svgEl('svg', { viewBox: '0 0 24 24', width: '24', height: '24' });
  cursorSvg.appendChild(
    svgEl('path', {
      d: 'M3 2l6 19 3.2-7.6L20 10.5 3 2z',
      className: 'tut-cursor-path',
    })
  );
  cursor.appendChild(cursorSvg);

  viewport.append(canvas, spotlight, ripple, cursor);
  stage.appendChild(viewport);

  // Caption bar
  const captionBar = el('div', { className: 'tut-caption-bar' });
  const captionTitle = el('strong', { className: 'tut-caption-title' }, '');
  const captionText = el('span', { className: 'tut-caption-text' }, '');
  captionBar.append(captionTitle, captionText);

  root.append(toolbar, chapters, progressTrack, stage, captionBar);
  mount.appendChild(root);

  function clearTimers() {
    for (const id of timers) clearTimeout(id);
    timers = [];
    if (progressRaf) {
      cancelAnimationFrame(progressRaf);
      progressRaf = null;
    }
  }

  function later(fn, ms) {
    const id = setTimeout(fn, ms);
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
    modeBadge.textContent = isAuthed ? 'Modo completo (8 escenas)' : 'Modo sin registro (4 escenas)';
    mount.querySelectorAll('.tut-auth-only').forEach((node) => {
      node.classList.toggle('hidden', !isAuthed);
    });
  }

  function highlightTarget(selector) {
    const target = selector ? canvas.querySelector(selector) : null;
    if (!target) {
      spotlight.classList.add('hidden');
      return null;
    }
    const canvasRect = canvas.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const left = targetRect.left - canvasRect.left - 4;
    const top = targetRect.top - canvasRect.top - 4;
    spotlight.style.left = `${left}px`;
    spotlight.style.top = `${top}px`;
    spotlight.style.width = `${targetRect.width + 8}px`;
    spotlight.style.height = `${targetRect.height + 8}px`;
    spotlight.classList.remove('hidden');
    return { x: left + targetRect.width * 0.55, y: top + targetRect.height * 0.55 };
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
    chip60.classList.remove('is-active');
    chip120.classList.add('is-active');
    chip160.classList.remove('is-active');
    kpiEntryVal.textContent = '8,00 €';
    kpiEntryMeta.textContent = '16 jug. · 4 mesas';
    kpiCostVal.textContent = '72,00 €';
    kpiProfitVal.textContent = '56,00 €';
    kpiBeVal.textContent = '9 jug.';
    marginVal.textContent = 'Objetivo: 48 €';
    typedText.textContent = '';
    revLine.setAttribute('y2', '28');
    revHandle.setAttribute('cy', '72');
  }

  function runSceneActions(scene) {
    resetSimVisuals();
    if (scene.id === 'attendance') {
      later(() => {
        const pt = highlightTarget('[data-tut-target="players"]');
        if (pt) {
          moveCursor(pt.x + 28, pt.y + 4);
          later(() => {
            triggerRipple(pt.x + 28, pt.y + 4);
            p16.classList.remove('is-active');
            p24.classList.add('is-active');
            kpiEntryVal.textContent = '5,00 €';
            kpiEntryMeta.textContent = '24 jug. · 6 mesas';
            kpiBeVal.textContent = '15 jug.';
          }, 650);
        }
      }, 650);
    } else if (scene.id === 'margin') {
      later(() => {
        const pt = highlightTarget('[data-tut-target="mode"]');
        if (pt) {
          moveCursor(pt.x + 12, pt.y - 10);
          later(() => {
            triggerRipple(pt.x + 12, pt.y - 10);
            mFixed.classList.remove('is-active');
            mPct.classList.add('is-active');
            marginVal.textContent = 'Margen: 50%';
            kpiEntryVal.textContent = '7,00 €';
            kpiProfitVal.textContent = '40,00 €';
          }, 700);
        }
      }, 650);
    } else if (scene.id === 'credit') {
      later(() => {
        const pt = highlightTarget('[data-tut-target="credit"]');
        if (pt) {
          moveCursor(pt.x + 40, pt.y - 26);
          later(() => {
            triggerRipple(pt.x + 40, pt.y - 26);
            chip120.classList.remove('is-active');
            chip160.classList.add('is-active');
            kpiCostVal.textContent = '96,00 €';
            kpiEntryVal.textContent = '9,00 €';
            kpiBeVal.textContent = '11 jug.';
          }, 750);
        }
      }, 750);
    } else if (scene.id === 'breakeven') {
      later(() => {
        const pt = highlightTarget('[data-tut-target="chart"]');
        if (pt) {
          moveCursor(pt.x, pt.y + 8);
          later(() => {
            triggerRipple(pt.x, pt.y + 8);
            revLine.setAttribute('y2', '12');
            revHandle.setAttribute('cy', '54');
            moveCursor(pt.x, pt.y - 18);
            kpiEntryVal.textContent = '11,00 €';
            kpiProfitVal.textContent = '104,00 €';
          }, 800);
        }
      }, 700);
    } else if (scene.id === 'entry-mode') {
      mFixed.classList.remove('is-active');
      mEntry.classList.add('is-active');
      kpiEntryVal.textContent = '15,00 €';
      kpiCostVal.textContent = '204,00 €';
      kpiProfitVal.textContent = '36,00 €';
      later(() => {
        const pt = highlightTarget('[data-tut-target="proposals"]');
        if (pt) moveCursor(pt.x, pt.y);
      }, 700);
    } else if (scene.id === 'cards') {
      const word = 'Rhystic Study';
      later(() => {
        const pt = highlightTarget('[data-tut-target="cards"]');
        if (pt) moveCursor(pt.x - 20, pt.y);
        for (let i = 0; i < word.length; i += 1) {
          later(() => {
            typedText.textContent = word.slice(0, i + 1);
          }, i * 95);
        }
      }, 550);
    } else if (scene.id === 'tiers') {
      kpiEntryVal.textContent = '15,00 €';
      kpiEntryMeta.textContent = 'Entrada invariante · +32 jug.';
      later(() => {
        const pt = highlightTarget('[data-tut-target="tiers"]');
        if (pt) {
          moveCursor(pt.x + 20, pt.y);
          later(() => triggerRipple(pt.x + 20, pt.y), 650);
        }
      }, 700);
    } else if (scene.id === 'history') {
      later(() => {
        const pt = highlightTarget('[data-tut-target="save"]');
        if (pt) {
          moveCursor(pt.x, pt.y);
          later(() => {
            triggerRipple(pt.x, pt.y);
            saveBtn.textContent = '✓ Guardado en Historial';
          }, 700);
        }
      }, 700);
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
    saveBtn.textContent = 'Guardar torneo';
    const scene = scenes[idx] || scenes[0];
    captionTitle.textContent = scene.title;
    captionText.textContent = scene.caption;
    chapters.querySelectorAll('.tut-chapter-btn').forEach((b, i) => {
      const act = i === idx;
      b.classList.toggle('active', act);
      b.setAttribute('aria-selected', act ? 'true' : 'false');
    });

    progressFill.style.width = '0%';
    sceneStartedAt = Date.now();
    viewport.scrollTo({ top: scene.scrollTop || 0, behavior: 'smooth' });

    later(() => highlightTarget(scene.target), 350);
    runSceneActions(scene);

    if (playing) {
      tickProgress(scene.duration);
      later(() => {
        currentIdx = (currentIdx + 1) % scenes.length;
        runScene(currentIdx);
      }, scene.duration);
    }
  }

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
