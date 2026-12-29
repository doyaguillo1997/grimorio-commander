const MONTHS_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

const WEEKDAYS_ES = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toIso(year, monthIdx, day) {
  return `${year}-${pad2(monthIdx + 1)}-${pad2(day)}`;
}

function parseIso(str) {
  const m = String(str || '').trim().match(ISO_RE);
  if (!m) return null;
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return null;
  return { year, monthIdx, day };
}

function todayIso() {
  const d = new Date();
  return toIso(d.getFullYear(), d.getMonth(), d.getDate());
}

export function initCustomDatepickers() {
  const inputs = Array.from(document.querySelectorAll('input[data-datepicker]'));
  if (!inputs.length) return;

  const popover = document.createElement('div');
  popover.className = 'themed-datepicker hidden';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', 'Selector de fecha');

  let activeInput = null;
  let viewYear = new Date().getFullYear();
  let viewMonth = new Date().getMonth();

  function positionPopover() {
    if (!activeInput || popover.classList.contains('hidden')) return;
    const rect = activeInput.getBoundingClientRect();
    const popW = 264;
    const popH = popover.offsetHeight || 292;
    let left = rect.left;
    let top = rect.bottom + 6;
    if (left + popW > window.innerWidth - 12) {
      left = Math.max(12, window.innerWidth - popW - 12);
    }
    if (top + popH > window.innerHeight - 12) {
      top = Math.max(12, rect.top - popH - 6);
    }
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
  }

  function closePopover() {
    popover.classList.add('hidden');
    activeInput = null;
  }

  function commitValue(isoStr) {
    if (!activeInput) return;
    const target = activeInput;
    target.value = isoStr;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    closePopover();
  }

  function renderCalendar() {
    popover.textContent = '';

    const head = document.createElement('div');
    head.className = 'dp-head';

    const btnPrev = document.createElement('button');
    btnPrev.type = 'button';
    btnPrev.className = 'dp-nav';
    btnPrev.setAttribute('aria-label', 'Mes anterior');
    btnPrev.textContent = '‹';
    btnPrev.addEventListener('click', (e) => {
      e.stopPropagation();
      viewMonth -= 1;
      if (viewMonth < 0) {
        viewMonth = 11;
        viewYear -= 1;
      }
      renderCalendar();
    });

    const title = document.createElement('div');
    title.className = 'dp-title';
    title.textContent = `${MONTHS_ES[viewMonth]} ${viewYear}`;

    const btnNext = document.createElement('button');
    btnNext.type = 'button';
    btnNext.className = 'dp-nav';
    btnNext.setAttribute('aria-label', 'Mes siguiente');
    btnNext.textContent = '›';
    btnNext.addEventListener('click', (e) => {
      e.stopPropagation();
      viewMonth += 1;
      if (viewMonth > 11) {
        viewMonth = 0;
        viewYear += 1;
      }
      renderCalendar();
    });

    head.append(btnPrev, title, btnNext);
    popover.appendChild(head);

    const weekdays = document.createElement('div');
    weekdays.className = 'dp-weekdays';
    for (const wd of WEEKDAYS_ES) {
      const span = document.createElement('span');
      span.textContent = wd;
      weekdays.appendChild(span);
    }
    popover.appendChild(weekdays);

    const grid = document.createElement('div');
    grid.className = 'dp-grid';

    const firstDay = new Date(viewYear, viewMonth, 1);
    const startOffset = (firstDay.getDay() + 6) % 7; // Monday = 0
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();

    const selectedIso = activeInput ? String(activeInput.value || '').trim() : '';
    const today = todayIso();

    for (let i = 0; i < 42; i += 1) {
      const dayBtn = document.createElement('button');
      dayBtn.type = 'button';
      dayBtn.className = 'dp-day';

      let cellYear = viewYear;
      let cellMonth = viewMonth;
      let cellDay = 1;

      if (i < startOffset) {
        cellDay = prevMonthDays - startOffset + i + 1;
        cellMonth = viewMonth - 1;
        if (cellMonth < 0) {
          cellMonth = 11;
          cellYear -= 1;
        }
        dayBtn.classList.add('is-outside');
      } else if (i >= startOffset + daysInMonth) {
        cellDay = i - startOffset - daysInMonth + 1;
        cellMonth = viewMonth + 1;
        if (cellMonth > 11) {
          cellMonth = 0;
          cellYear += 1;
        }
        dayBtn.classList.add('is-outside');
      } else {
        cellDay = i - startOffset + 1;
      }

      const iso = toIso(cellYear, cellMonth, cellDay);
      dayBtn.textContent = String(cellDay);
      if (iso === today) dayBtn.classList.add('is-today');
      if (iso === selectedIso) dayBtn.classList.add('is-selected');

      dayBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        commitValue(iso);
      });
      grid.appendChild(dayBtn);
    }

    popover.appendChild(grid);

    const foot = document.createElement('div');
    foot.className = 'dp-foot';

    if (activeInput && !activeInput.required) {
      const btnClear = document.createElement('button');
      btnClear.type = 'button';
      btnClear.className = 'dp-foot-btn';
      btnClear.textContent = 'Limpiar';
      btnClear.addEventListener('click', (e) => {
        e.stopPropagation();
        commitValue('');
      });
      foot.appendChild(btnClear);
    } else {
      const spacer = document.createElement('span');
      foot.appendChild(spacer);
    }

    const btnToday = document.createElement('button');
    btnToday.type = 'button';
    btnToday.className = 'dp-foot-btn is-accent';
    btnToday.textContent = 'Hoy';
    btnToday.addEventListener('click', (e) => {
      e.stopPropagation();
      commitValue(today);
    });
    foot.appendChild(btnToday);
    popover.appendChild(foot);
  }

  function openForInput(input) {
    activeInput = input;
    const parsed = parseIso(input.value) || parseIso(todayIso());
    viewYear = parsed.year;
    viewMonth = parsed.monthIdx;

    // Mount inside dialog if inside a modal <dialog> so it renders in the top layer
    const host = input.closest('dialog') || document.body;
    if (popover.parentNode !== host) {
      host.appendChild(popover);
    }

    renderCalendar();
    popover.classList.remove('hidden');
    positionPopover();
  }

  for (const input of inputs) {
    input.classList.add('dp-input');
    input.addEventListener('click', (e) => {
      e.stopPropagation();
      if (activeInput === input && !popover.classList.contains('hidden')) {
        closePopover();
      } else {
        openForInput(input);
      }
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openForInput(input);
      } else if (e.key === 'Escape') {
        closePopover();
      }
    });
  }

  document.addEventListener('click', (e) => {
    if (!activeInput || popover.classList.contains('hidden')) return;
    if (popover.contains(e.target) || e.target === activeInput) return;
    closePopover();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !popover.classList.contains('hidden')) {
      closePopover();
    }
  });

  window.addEventListener('resize', closePopover);
  window.addEventListener('scroll', closePopover, { passive: true });
}
