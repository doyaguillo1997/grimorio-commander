import { createScopedAuthClient, formatAuthError } from '/auth.js';

const adminAuth = createScopedAuthClient({ appName: 'topcut-admin', persistence: 'session' });

const THEME_STORAGE_KEY = 'commander-calc-theme';

const $ = (id) => document.getElementById(id);

const els = {
  gate: $('admin-gate'),
  gateError: $('admin-gate-error'),
  googleBtn: $('btn-admin-google'),
  gateThemeBtn: $('btn-admin-gate-theme'),
  shell: $('admin-shell'),
  roleBadge: $('admin-role-badge'),
  identityLabel: $('admin-identity-label'),
  viewTitle: $('admin-view-title'),
  lastUpdated: $('admin-last-updated'),
  autoRefreshBtn: $('btn-admin-autorefresh'),
  refreshBtn: $('btn-admin-refresh'),
  themeBtn: $('btn-admin-theme'),
  logoutBtn: $('btn-admin-logout'),
  navIam: $('nav-admin-iam'),
  navAudit: $('nav-admin-audit'),
  verificationsBadge: $('admin-verifications-badge'),
  verificationsStatusFilter: $('verifications-status-filter'),
  verificationsTbody: $('verifications-tbody'),
  toast: $('admin-toast'),
  // Overview
  overviewKpis: $('overview-kpis'),
  overviewFormats: $('overview-formats-chart'),
  overviewMonths: $('overview-months-chart'),
  overviewTopUsers: $('overview-top-users'),
  gotoUsersBtn: $('btn-goto-users'),
  // Costs
  costsKpis: $('costs-kpis'),
  costsModeNote: $('costs-mode-note'),
  costsTbody: $('costs-services-tbody'),
  costsLinksGrid: $('costs-links-grid'),
  openAddServiceBtn: $('btn-open-add-service'),
  // Users
  usersSearch: $('users-search'),
  usersTierFilter: $('users-tier-filter'),
  usersSort: $('users-sort'),
  usersTbody: $('users-tbody'),
  // IAM
  iamForm: $('admin-iam-form'),
  iamEmail: $('admin-iam-email'),
  iamName: $('admin-iam-name'),
  iamRole: $('admin-iam-role'),
  iamMsg: $('admin-iam-msg'),
  iamTbody: $('admin-iam-tbody'),
  // Audit
  auditTbody: $('admin-audit-tbody'),
  // User detail dialog
  userDialog: $('admin-user-dialog'),
  userDialogTitle: $('user-dialog-title'),
  userDialogClose: $('user-dialog-close'),
  userDialogSummary: $('user-dialog-summary'),
  userMetaForm: $('user-meta-form'),
  metaPlanTier: $('meta-plan-tier'),
  metaStatus: $('meta-status'),
  metaNote: $('meta-note'),
  userDialogMembers: $('user-dialog-members'),
  userDialogTournaments: $('user-dialog-tournaments'),
  // Add / edit service dialog
  serviceDialog: $('admin-service-dialog'),
  serviceDialogTitle: $('service-dialog-title'),
  serviceDialogSubmit: $('service-dialog-submit'),
  serviceForm: $('admin-service-form'),
  serviceClose: $('service-dialog-close'),
  svcName: $('svc-name'),
  svcCategory: $('svc-category'),
  svcCost: $('svc-cost'),
  svcCurrency: $('svc-currency'),
  svcUsage: $('svc-usage'),
  svcUrl: $('svc-url'),
  svcNotes: $('svc-notes'),
};

const AUTO_REFRESH_INTERVAL_MS = 30_000;

const VIEW_TITLES = {
  overview: 'Resumen global',
  costs: 'Costes y servicios',
  users: 'Consumo por usuario',
  verifications: 'Verificaciones de tiendas',
  iam: 'IAM Administradores',
  audit: 'Auditoría',
};

let activeAdmin = null;
let activeView = 'overview';
let cachedUsers = [];
let selectedUserUid = '';
let editingServiceId = '';
let toastTimer = null;
let verifyingSession = false;
let autoRefreshEnabled = true;
let autoRefreshTimer = null;
let isRefreshingView = false;
let refreshSeq = 0;
let lastUpdatedAtMs = 0;

function applyTheme(theme) {
  if (theme === 'space-marines' || theme === 'light') {
    document.documentElement.dataset.theme = 'space-marines';
  } else {
    delete document.documentElement.dataset.theme;
  }
}

function toggleTheme() {
  const isLight = document.documentElement.dataset.theme === 'space-marines';
  const next = isLight ? 'chaos' : 'space-marines';
  applyTheme(next);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // ignore storage errors
  }
}

function showToast(msg) {
  if (!els.toast) return;
  els.toast.textContent = msg;
  els.toast.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 3200);
}

function showGateError(msg = '') {
  if (!els.gateError) return;
  els.gateError.textContent = msg;
  els.gateError.classList.toggle('hidden', !msg);
}

function showIamMsg(msg = '', isError = true) {
  if (!els.iamMsg) return;
  els.iamMsg.textContent = msg;
  els.iamMsg.classList.toggle('iam-ok', !isError);
  els.iamMsg.classList.toggle('hidden', !msg);
}

function fmtNum(n) {
  return (Number(n) || 0).toLocaleString('es-ES');
}

function fmtMoney(n, cur = 'EUR') {
  const val = Number(n) || 0;
  try {
    return val.toLocaleString('es-ES', {
      style: 'currency',
      currency: String(cur || 'EUR').toUpperCase(),
      maximumFractionDigits: 2,
    });
  } catch {
    return `${val.toFixed(2)} ${cur}`;
  }
}

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' });
}

function can(perm) {
  return Boolean(activeAdmin?.permissions?.includes(perm));
}

async function apiFetch(path, options = {}) {
  const token = await adminAuth.getIdToken();
  const headers = {
    Accept: 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => null);
  const authRevoked =
    path !== '/api/admin/me' &&
    (res.status === 401 ||
      (res.status === 403 &&
        ['not_in_allowlist', 'email_not_verified', 'non_google_provider'].includes(data?.code)));
  if (authRevoked && activeAdmin) {
    await adminAuth.signOutUser();
    showGate();
    showGateError(data?.error || 'Tu sesión de administrador ya no está autorizada.');
  }
  return { ok: res.ok, status: res.status, data };
}

function makeKpi(label, value, sub = '') {
  const div = document.createElement('div');
  div.className = 'admin-kpi';
  const l = document.createElement('span');
  l.className = 'admin-kpi-label';
  l.textContent = label;
  const v = document.createElement('strong');
  v.className = 'admin-kpi-value';
  v.textContent = value;
  div.append(l, v);
  if (sub) {
    const s = document.createElement('span');
    s.className = 'admin-kpi-sub';
    s.textContent = sub;
    div.appendChild(s);
  }
  return div;
}

function makeBadge(text, variant = '') {
  const span = document.createElement('span');
  span.className = `admin-badge${variant ? ` ${variant}` : ''}`;
  span.textContent = text;
  return span;
}

function renderBars(container, rows, labelKey, valueKey, formatVal) {
  container.textContent = '';
  if (!rows || rows.length === 0) {
    const p = document.createElement('p');
    p.className = 'field-hint';
    p.textContent = 'Sin datos todavía.';
    container.appendChild(p);
    return;
  }
  const max = Math.max(1, ...rows.map((r) => Number(r[valueKey]) || 0));
  for (const r of rows) {
    const row = document.createElement('div');
    row.className = 'admin-bar-row';
    const label = document.createElement('span');
    label.textContent = String(r[labelKey] || '—');
    const track = document.createElement('div');
    track.className = 'admin-bar-track';
    const fill = document.createElement('div');
    fill.className = 'admin-bar-fill';
    fill.style.width = `${Math.max(4, Math.round(((Number(r[valueKey]) || 0) / max) * 100))}%`;
    track.appendChild(fill);
    const val = document.createElement('span');
    val.className = 'admin-bar-val';
    val.textContent = formatVal(r);
    row.append(label, track, val);
    container.appendChild(row);
  }
}

function setAdminView(view) {
  activeView = VIEW_TITLES[view] ? view : 'overview';
  if (els.viewTitle) els.viewTitle.textContent = VIEW_TITLES[activeView];
  for (const btn of document.querySelectorAll('[data-admin-view]')) {
    const isAct = btn.getAttribute('data-admin-view') === activeView;
    btn.classList.toggle('active', isAct);
    btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
  }
  for (const key of Object.keys(VIEW_TITLES)) {
    const sec = $(`admin-view-${key}`);
    sec?.classList.toggle('hidden', key !== activeView);
  }
  refreshActiveView();
}

function updateLastRefreshedLabel(date = new Date()) {
  lastUpdatedAtMs = date.getTime();
  if (!els.lastUpdated) return;
  const timeStr = date.toLocaleTimeString('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  els.lastUpdated.textContent = `Actualizado ${timeStr}`;
}

function updateAutoRefreshButton() {
  if (!els.autoRefreshBtn) return;
  els.autoRefreshBtn.setAttribute('aria-pressed', String(autoRefreshEnabled));
  els.autoRefreshBtn.classList.toggle('is-paused', !autoRefreshEnabled);
  els.autoRefreshBtn.textContent = autoRefreshEnabled ? 'Auto: 30s' : 'Auto: pausa';
  els.autoRefreshBtn.title = autoRefreshEnabled
    ? 'Pausar actualización automática (30 s)'
    : 'Reanudar actualización automática (30 s)';
}

function shouldAutoRefresh() {
  return Boolean(
    activeAdmin &&
      autoRefreshEnabled &&
      !document.hidden &&
      (activeView === 'overview' || activeView === 'costs')
  );
}

function stopAutoRefresh() {
  if (autoRefreshTimer) {
    clearInterval(autoRefreshTimer);
    autoRefreshTimer = null;
  }
}

function startAutoRefresh() {
  stopAutoRefresh();
  if (!activeAdmin || !autoRefreshEnabled || document.hidden) return;
  autoRefreshTimer = setInterval(() => {
    if (shouldAutoRefresh() && !isRefreshingView) {
      refreshActiveView({ fromAuto: true });
    }
  }, AUTO_REFRESH_INTERVAL_MS);
}

async function refreshActiveView({ fromAuto = false } = {}) {
  if (!activeAdmin) return;
  if (fromAuto && isRefreshingView) return;
  const mySeq = ++refreshSeq;
  const isStale = () => mySeq !== refreshSeq || !activeAdmin;
  isRefreshingView = true;
  try {
    if (activeView === 'overview') await loadOverview({ isStale, silent: fromAuto });
    else if (activeView === 'costs') await loadCosts({ isStale, silent: fromAuto });
    else if (activeView === 'users') await loadUsers({ isStale });
    else if (activeView === 'verifications') await loadVerifications({ isStale });
    else if (activeView === 'iam') await loadIam({ isStale });
    else if (activeView === 'audit') await loadAudit({ isStale });
  } finally {
    if (mySeq === refreshSeq) {
      isRefreshingView = false;
    }
  }
}

function formatTotalsByCurrency(totalsByCurrency = {}, primaryCur = 'USD', fallbackTotal = 0) {
  const entries = Object.entries(totalsByCurrency || {}).filter(([, amt]) => Number(amt) > 0);
  if (entries.length === 0) return fmtMoney(fallbackTotal, primaryCur);
  if (entries.length === 1) return fmtMoney(entries[0][1], entries[0][0]);
  return entries.map(([cur, amt]) => fmtMoney(amt, cur)).join(' + ');
}

async function loadOverview({ isStale = () => false, silent = false } = {}) {
  const { ok, data } = await apiFetch('/api/admin/overview');
  if (isStale()) return;
  if (!ok || !data?.ok) {
    if (!silent) showToast(data?.error || 'No se pudo cargar el resumen global.');
    return;
  }
  const t = data.totals || {};
  const cs = data.costSummary || {};
  const primaryCur = t.primaryCurrency || 'EUR';
  const curSub = t.hasMixedCurrencies ? 'Varias divisas (sin convertir)' : `Coste real: ${fmtMoney(t.prizeCostVolume, primaryCur)}`;
  const revSub = t.hasMixedCurrencies ? 'Varias divisas (ver detalle)' : `Beneficio neto: ${fmtMoney(t.netProfit, primaryCur)}`;
  const costVal = formatTotalsByCurrency(cs.totalsByCurrency, cs.currency || 'USD', cs.totalMonthlyCost);
  els.overviewKpis.textContent = '';
  els.overviewKpis.append(
    makeKpi('Cuentas totales', fmtNum(t.users), `${fmtNum(t.iamMembers)} colaboradores IAM`),
    makeKpi('Torneos creados', fmtNum(t.tournaments), `${fmtNum(t.players)} jugadores totales`),
    makeKpi('Volumen de premios', fmtMoney(t.prizeMarketVolume, primaryCur), curSub),
    makeKpi('Ingresos gestionados', fmtMoney(t.revenue, primaryCur), revSub),
    makeKpi(
      'Coste infra / mes',
      costVal,
      cs.mode === 'live-billing' ? 'Facturación real (BigQuery)' : 'Estimación + enlaces'
    ),
    makeKpi('Administradores', fmtNum(t.admins), 'Acceso solo Google autorizado')
  );

  renderBars(els.overviewFormats, data.byFormat || [], 'format', 'tournaments', (r) => `${r.tournaments} torneos`);
  renderBars(els.overviewMonths, data.byMonth || [], 'month', 'tournaments', (r) => `${r.tournaments} (${r.players} jug.)`);

  els.overviewTopUsers.textContent = '';
  for (const u of data.topUsers || []) {
    const tr = document.createElement('tr');
    const tdUser = document.createElement('td');
    const main = document.createElement('strong');
    main.textContent = u.displayName || u.email || u.uid;
    tdUser.appendChild(main);
    if (u.email && u.displayName) {
      const sub = document.createElement('span');
      sub.className = 'admin-subtext';
      sub.textContent = u.email;
      tdUser.appendChild(sub);
    }
    const tdT = document.createElement('td');
    tdT.textContent = fmtNum(u.tournamentsCount);
    const tdP = document.createElement('td');
    tdP.textContent = fmtNum(u.totalPlayers);
    const tdV = document.createElement('td');
    tdV.textContent = fmtMoney(u.totalPrizeMarketVolume, u.primaryCurrency || primaryCur);
    const tdM = document.createElement('td');
    tdM.textContent = fmtNum(u.membersCount);
    const tdPlan = document.createElement('td');
    const tier = u.adminMeta?.planTier || u.suggestedPlan?.tier || 'free';
    tdPlan.appendChild(makeBadge(tier.toUpperCase(), tier));
    tr.append(tdUser, tdT, tdP, tdV, tdM, tdPlan);
    els.overviewTopUsers.appendChild(tr);
  }
  updateLastRefreshedLabel();
}

function sourceLabel(src) {
  if (src === 'live-billing') return { text: 'En vivo (Billing)', cls: 'live' };
  if (src === 'live-metrics-estimated') return { text: 'Métricas vivas', cls: 'live' };
  if (src === 'configured') return { text: 'Configurado', cls: 'estimated' };
  if (src === 'estimated') return { text: 'Estimado', cls: 'estimated' };
  return { text: 'Solo enlace', cls: 'link-only' };
}

async function loadCosts({ isStale = () => false, silent = false } = {}) {
  const { ok, data } = await apiFetch('/api/admin/costs');
  if (isStale()) return;
  if (!ok || !data?.ok) {
    if (!silent) showToast(data?.error || 'No se pudieron cargar los costes.');
    return;
  }

  els.openAddServiceBtn?.classList.toggle('hidden', !can('admins:manage'));

  const bqOk = Boolean(data.integrations?.bigQueryBilling?.available);
  const monOk = Boolean(data.integrations?.cloudMonitoring?.available);
  const totalCostLabel = formatTotalsByCurrency(data.totalsByCurrency, data.currency || 'USD', data.totalMonthlyCost);
  els.costsKpis.textContent = '';
  els.costsKpis.append(
    makeKpi(
      'Coste total mensual',
      totalCostLabel,
      data.hasMixedCurrencies
        ? 'Divisas separadas (sin conversión)'
        : bqOk
          ? 'Real desde BigQuery Export'
          : 'Estimación según uso real'
    ),
    makeKpi('Servicios integrados', fmtNum((data.services || []).length), 'Cloud Run, Firebase y APIs'),
    makeKpi('BigQuery Billing', bqOk ? 'Conectado' : 'Pendiente', data.integrations?.bigQueryBilling?.reason || 'OK'),
    makeKpi('Cloud Monitoring', monOk ? 'Conectado' : 'Pendiente', data.integrations?.cloudMonitoring?.reason || 'OK')
  );

  els.costsModeNote.textContent = bqOk
    ? 'Los importes de GCP/Firebase provienen directamente de tu exportación de facturación en BigQuery.'
    : 'No hay exportación BigQuery activa todavía: mostramos estimaciones transparentes de Firestore/Auth y enlaces directos a la facturación real.';

  els.costsTbody.textContent = '';
  for (const s of data.services || []) {
    const tr = document.createElement('tr');
    const tdName = document.createElement('td');
    const strong = document.createElement('strong');
    strong.textContent = s.name;
    tdName.appendChild(strong);
    if (s.notes) {
      const sub = document.createElement('span');
      sub.className = 'admin-subtext';
      sub.textContent = s.notes;
      tdName.appendChild(sub);
    }

    const tdCat = document.createElement('td');
    tdCat.textContent = s.category;
    const tdUsage = document.createElement('td');
    tdUsage.textContent = s.usageLabel || '—';
    const tdCost = document.createElement('td');
    tdCost.textContent = s.monthlyCost === null ? '—' : fmtMoney(s.monthlyCost, s.currency || data.currency || 'USD');
    const tdSrc = document.createElement('td');
    const sl = sourceLabel(s.source);
    tdSrc.appendChild(makeBadge(sl.text, sl.cls));

    const tdLink = document.createElement('td');
    if (s.consoleUrl) {
      const a = document.createElement('a');
      a.href = s.consoleUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'mac-btn mac-btn-secondary mac-btn-sm';
      a.textContent = 'Abrir';
      tdLink.appendChild(a);
    } else {
      tdLink.textContent = '—';
    }

    const tdActions = document.createElement('td');
    if (s.custom && can('admins:manage')) {
      const wrap = document.createElement('div');
      wrap.className = 'admin-row-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'mac-btn mac-btn-secondary mac-btn-sm';
      editBtn.textContent = 'Editar';
      editBtn.addEventListener('click', () => openServiceDialog(s));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'mac-btn mac-btn-secondary mac-btn-sm';
      delBtn.textContent = 'Eliminar';
      delBtn.addEventListener('click', async () => {
        const res = await apiFetch(`/api/admin/services/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
        if (res.ok) {
          showToast('Servicio eliminado.');
          await loadCosts();
        } else {
          showToast(res.data?.error || 'No se pudo eliminar.');
        }
      });

      wrap.append(editBtn, delBtn);
      tdActions.appendChild(wrap);
    }

    tr.append(tdName, tdCat, tdUsage, tdCost, tdSrc, tdLink, tdActions);
    els.costsTbody.appendChild(tr);
  }

  els.costsLinksGrid.textContent = '';
  const links = data.links || {};
  const entries = [
    ['Cloud Billing', 'Facturación y presupuestos', links.billing],
    ['Cloud Run Metrics', 'CPU, memoria y peticiones', links.cloudRunMetrics],
    ['Firestore Usage', 'Lecturas, escrituras y storage', links.firestoreUsage],
    ['Firebase Auth', 'Usuarios activos y proveedores', links.firebaseAuth],
    ['Cloud Monitoring', 'Alertas y paneles', links.monitoring],
    ['BigQuery', 'Exportación detallada de costes', links.bigQuery],
  ];
  for (const [title, desc, href] of entries) {
    if (!href) continue;
    const a = document.createElement('a');
    a.className = 'admin-link-card';
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    const strong = document.createElement('strong');
    strong.textContent = title;
    const span = document.createElement('span');
    span.className = 'admin-subtext';
    span.textContent = desc;
    a.append(strong, span);
    els.costsLinksGrid.appendChild(a);
  }
  updateLastRefreshedLabel();
}

function closeServiceDialog() {
  editingServiceId = '';
  els.serviceForm?.reset();
  els.serviceDialog?.close();
}

function openServiceDialog(service = null) {
  els.serviceForm?.reset();
  if (service && service.id) {
    editingServiceId = String(service.id);
    if (els.serviceDialogTitle) els.serviceDialogTitle.textContent = 'Editar servicio o API externa';
    if (els.serviceDialogSubmit) els.serviceDialogSubmit.textContent = 'Guardar cambios';
    els.svcName.value = service.name || '';
    const requestedCategory = service.category || 'external-api';
    const hasCategoryOption = Array.from(els.svcCategory?.options || []).some((o) => o.value === requestedCategory);
    els.svcCategory.value = hasCategoryOption ? requestedCategory : 'external-api';
    els.svcCost.value = service.monthlyCost === null || service.monthlyCost === undefined ? '' : String(service.monthlyCost);
    els.svcCurrency.value = String(service.currency || 'USD').toUpperCase() === 'EUR' ? 'EUR' : 'USD';
    els.svcUsage.value = service.monthlyUsageLabel ?? (service.usageLabel === 'Sin telemetría automática' ? '' : service.usageLabel || '');
    els.svcUrl.value = service.rawConsoleUrl ?? '';
    els.svcNotes.value = service.notes || '';
  } else {
    editingServiceId = '';
    if (els.serviceDialogTitle) els.serviceDialogTitle.textContent = 'Integrar servicio o API externa';
    if (els.serviceDialogSubmit) els.serviceDialogSubmit.textContent = 'Guardar servicio';
    els.svcCurrency.value = 'EUR';
  }
  els.serviceDialog?.showModal();
}

async function loadUsers({ isStale = () => false } = {}) {
  const { ok, data } = await apiFetch('/api/admin/users');
  if (isStale()) return;
  if (!ok || !data?.ok) {
    showToast(data?.error || 'No se pudieron cargar los usuarios.');
    return;
  }
  cachedUsers = data.users || [];
  renderUsersTable();
  updateLastRefreshedLabel();
}

function renderUsersTable() {
  const q = String(els.usersSearch?.value || '').trim().toLowerCase();
  const tierFilter = String(els.usersTierFilter?.value || 'all');
  const sortKey = String(els.usersSort?.value || 'tournaments');

  let list = [...cachedUsers];
  if (q) {
    list = list.filter((u) => `${u.email} ${u.displayName} ${u.uid}`.toLowerCase().includes(q));
  }
  if (tierFilter !== 'all') {
    list = list.filter((u) => (u.adminMeta?.planTier || u.suggestedPlan?.tier || 'free') === tierFilter);
  }

  const sorters = {
    tournaments: (a, b) => b.tournamentsCount - a.tournamentsCount,
    players: (a, b) => b.totalPlayers - a.totalPlayers,
    prizes: (a, b) => b.totalPrizeMarketVolume - a.totalPrizeMarketVolume,
    members: (a, b) => b.membersCount - a.membersCount,
    revenue: (a, b) => b.totalRevenue - a.totalRevenue,
  };
  list.sort(sorters[sortKey] || sorters.tournaments);

  els.usersTbody.textContent = '';
  if (list.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 9;
    td.className = 'field-hint';
    td.textContent = 'No hay usuarios que coincidan con el filtro.';
    tr.appendChild(td);
    els.usersTbody.appendChild(tr);
    return;
  }

  for (const u of list) {
    const tr = document.createElement('tr');
    const tdUser = document.createElement('td');
    const strong = document.createElement('strong');
    strong.textContent = u.displayName || u.email || u.uid;
    tdUser.appendChild(strong);
    const sub = document.createElement('span');
    sub.className = 'admin-subtext';
    sub.textContent = u.email || u.uid;
    tdUser.appendChild(sub);

    const tdT = document.createElement('td');
    tdT.textContent = fmtNum(u.tournamentsCount);
    const tdP = document.createElement('td');
    tdP.textContent = fmtNum(u.totalPlayers);
    const tdV = document.createElement('td');
    tdV.textContent = fmtMoney(u.totalPrizeMarketVolume, u.primaryCurrency || 'EUR');
    const tdR = document.createElement('td');
    tdR.textContent = fmtMoney(u.totalRevenue, u.primaryCurrency || 'EUR');
    const tdM = document.createElement('td');
    tdM.textContent = fmtNum(u.membersCount);

    const tdPlan = document.createElement('td');
    const eff = u.adminMeta?.planTier || u.suggestedPlan?.tier || 'free';
    tdPlan.appendChild(makeBadge(eff.toUpperCase(), eff));
    if (u.suggestedPlan?.reason) {
      const hint = document.createElement('span');
      hint.className = 'admin-subtext';
      hint.textContent = u.suggestedPlan.reason;
      tdPlan.appendChild(hint);
    }

    const tdStatus = document.createElement('td');
    const status = u.adminMeta?.status || 'active';
    tdStatus.appendChild(makeBadge(status === 'suspended' ? 'Suspendida' : status === 'review' ? 'Revisión' : 'Activa', status === 'active' ? 'live' : 'estimated'));

    const tdAct = document.createElement('td');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mac-btn mac-btn-secondary mac-btn-sm';
    btn.textContent = 'Detalle';
    btn.addEventListener('click', () => openUserDetail(u.uid));
    tdAct.appendChild(btn);

    tr.append(tdUser, tdT, tdP, tdV, tdR, tdM, tdPlan, tdStatus, tdAct);
    els.usersTbody.appendChild(tr);
  }
}

async function openUserDetail(uid) {
  selectedUserUid = uid;
  const { ok, data } = await apiFetch(`/api/admin/users/${encodeURIComponent(uid)}`);
  if (!ok || !data?.ok) {
    showToast(data?.error || 'No se pudo abrir el detalle.');
    return;
  }
  const u = data.user;
  const userCur = u.primaryCurrency || 'EUR';
  els.userDialogTitle.textContent = u.displayName || u.email || u.uid;
  els.userDialogSummary.textContent = '';
  els.userDialogSummary.append(
    makeKpi('Torneos', fmtNum(u.tournamentsCount)),
    makeKpi('Jugadores', fmtNum(u.totalPlayers)),
    makeKpi('Vol. premios', fmtMoney(u.totalPrizeMarketVolume, userCur)),
    makeKpi('Ingresos', fmtMoney(u.totalRevenue, userCur)),
    makeKpi('Storage aprox.', `${(u.storageBytes / 1024).toFixed(1)} KB`),
    makeKpi('Plan sugerido', (u.suggestedPlan?.tier || 'free').toUpperCase())
  );
  if (!can('users:manage') && u.adminMeta?.adminNote) {
    els.userDialogSummary.appendChild(makeKpi('Notas internas', u.adminMeta.adminNote));
  }

  els.userMetaForm.classList.toggle('hidden', !can('users:manage'));
  els.metaPlanTier.value = u.adminMeta?.planTier || '';
  els.metaStatus.value = u.adminMeta?.status || 'active';
  els.metaNote.value = u.adminMeta?.adminNote || '';

  els.userDialogMembers.textContent = '';
  if (!data.members || data.members.length === 0) {
    const li = document.createElement('li');
    li.className = 'field-hint';
    li.textContent = 'Sin colaboradores IAM añadidos.';
    els.userDialogMembers.appendChild(li);
  } else {
    for (const m of data.members) {
      const li = document.createElement('li');
      li.className = 'iam-member-row';
      const span = document.createElement('span');
      span.textContent = m.email || '';
      li.append(span, makeBadge(m.role === 'editor' ? 'Editor' : 'Solo lectura'));
      els.userDialogMembers.appendChild(li);
    }
  }

  els.userDialogTournaments.textContent = '';
  for (const t of data.recentTournaments || []) {
    const tr = document.createElement('tr');
    const c1 = document.createElement('td');
    c1.textContent = t.playedAt || '—';
    const c2 = document.createElement('td');
    c2.textContent = t.name;
    const c3 = document.createElement('td');
    c3.textContent = t.format;
    const c4 = document.createElement('td');
    c4.textContent = fmtNum(t.players);
    const c5 = document.createElement('td');
    c5.textContent = fmtMoney(t.totalRevenue, t.currency || 'EUR');
    tr.append(c1, c2, c3, c4, c5);
    els.userDialogTournaments.appendChild(tr);
  }

  els.userDialog.showModal();
}

async function loadIam({ isStale = () => false } = {}) {
  if (!can('admins:manage')) return;
  showIamMsg('');
  const { ok, data } = await apiFetch('/api/admin/iam');
  if (isStale()) return;
  if (!ok || !data?.ok) {
    showIamMsg(data?.error || 'No se pudo cargar IAM.', true);
    return;
  }
  els.iamTbody.textContent = '';
  for (const a of data.admins || []) {
    const tr = document.createElement('tr');
    const tdEmail = document.createElement('td');
    tdEmail.textContent = a.email;
    const tdName = document.createElement('td');
    tdName.textContent = a.displayName || '—';

    const tdRole = document.createElement('td');
    if (a.protected) {
      tdRole.appendChild(makeBadge('OWNER', 'enterprise'));
    } else {
      const sel = document.createElement('select');
      sel.className = 'mac-select iam-role-mini';
      for (const [val, label] of [
        ['viewer', 'Viewer'],
        ['admin', 'Admin'],
        ['owner', 'Owner'],
      ]) {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        if (a.role === val) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.addEventListener('change', async () => {
        const res = await apiFetch(`/api/admin/iam/${encodeURIComponent(a.id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: sel.value }),
        });
        if (!res.ok) {
          showIamMsg(res.data?.error || 'No se pudo actualizar el rol.', true);
          await loadIam();
        } else {
          showIamMsg(`Rol actualizado para ${a.email}.`, false);
        }
      });
      tdRole.appendChild(sel);
    }

    const tdSrc = document.createElement('td');
    tdSrc.appendChild(makeBadge(a.source === 'env' ? 'Entorno (protegido)' : 'Firestore', a.source === 'env' ? 'live' : ''));
    const tdAdded = document.createElement('td');
    tdAdded.textContent = a.addedBy || '—';

    const tdDel = document.createElement('td');
    if (!a.protected) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mac-btn mac-btn-secondary mac-btn-sm';
      btn.textContent = 'Revocar';
      btn.addEventListener('click', async () => {
        const res = await apiFetch(`/api/admin/iam/${encodeURIComponent(a.id)}`, { method: 'DELETE' });
        if (!res.ok) {
          showIamMsg(res.data?.error || 'No se pudo revocar.', true);
        } else {
          showIamMsg(`Acceso revocado para ${a.email}.`, false);
          await loadIam();
        }
      });
      tdDel.appendChild(btn);
    }
    tr.append(tdEmail, tdName, tdRole, tdSrc, tdAdded, tdDel);
    els.iamTbody.appendChild(tr);
  }
  updateLastRefreshedLabel();
}

async function loadVerifications({ isStale = () => false } = {}) {
  const status = els.verificationsStatusFilter?.value || 'pending_review';
  const { ok, data } = await apiFetch(`/api/admin/verifications?status=${encodeURIComponent(status)}&limit=100`);
  if (isStale()) return;
  if (!ok || !data?.ok) {
    showToast(data?.error || 'No se pudieron cargar las verificaciones.');
    return;
  }
  const requests = data.requests || [];
  if (els.verificationsBadge && status === 'pending_review') {
    els.verificationsBadge.textContent = String(requests.length);
  }
  if (!els.verificationsTbody) return;
  els.verificationsTbody.textContent = '';
  if (requests.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.className = 'field-hint';
    td.textContent = 'No hay solicitudes en este estado.';
    tr.appendChild(td);
    els.verificationsTbody.appendChild(tr);
    return;
  }
  const methodLabels = {
    google_phone: 'Teléfono oficial',
    domain_email: 'Correo dominio',
    social_dm: 'DM Redes',
  };
  const statusLabels = {
    code_generated: ['Código generado', ''],
    code_sent: ['Código enviado', ''],
    pending_review: ['Pendiente', 'review'],
    approved: ['Aprobada', 'active'],
    rejected: ['Rechazada', 'suspended'],
    expired: ['Caducada', ''],
  };
  const canManage = can('users:manage');

  for (const r of requests) {
    const tr = document.createElement('tr');
    const tdStore = document.createElement('td');
    const sName = document.createElement('strong');
    sName.textContent = r.storeName || r.storeId || 'Tienda';
    const sAddr = document.createElement('div');
    sAddr.className = 'field-hint';
    sAddr.textContent = r.storeAddress || '';
    tdStore.append(sName, sAddr);

    const tdMethod = document.createElement('td');
    tdMethod.appendChild(makeBadge(methodLabels[r.method] || r.method || '—'));

    const tdData = document.createElement('td');
    const parts = [];
    if (r.verificationCode) parts.push(`Código: ${r.verificationCode}`);
    if (r.payload?.platform) parts.push(r.payload.platform);
    if (r.payload?.handle) parts.push(r.payload.handle);
    if (r.payload?.phone) parts.push(r.payload.phone);
    if (r.payload?.googleMapsUrl) parts.push(r.payload.googleMapsUrl);
    if (r.payload?.websiteUrl) parts.push(r.payload.websiteUrl);
    if (r.payload?.email) parts.push(r.payload.email);
    tdData.textContent = parts.join(' · ') || '—';

    const tdDate = document.createElement('td');
    tdDate.textContent = fmtDate(r.submittedAt || r.createdAt);

    const tdStatus = document.createElement('td');
    const [stText, stCls] = statusLabels[r.status] || [r.status || '—', ''];
    tdStatus.appendChild(makeBadge(stText, stCls));
    if (r.rejectionReason) {
      const rNote = document.createElement('div');
      rNote.className = 'field-hint';
      rNote.textContent = r.rejectionReason;
      tdStatus.appendChild(rNote);
    }

    const tdAct = document.createElement('td');
    if (canManage && ['pending_review', 'code_sent', 'code_generated'].includes(r.status)) {
      const approveBtn = document.createElement('button');
      approveBtn.type = 'button';
      approveBtn.className = 'mac-btn mac-btn-primary mac-btn-sm';
      approveBtn.textContent = 'Aprobar';
      approveBtn.addEventListener('click', async () => {
        const res = await apiFetch(`/api/admin/verifications/${encodeURIComponent(r.id)}/decision`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ decision: 'approve' }),
        });
        if (!res.ok) return showToast(res.data?.error || 'No se pudo aprobar.');
        showToast('Tienda verificada (Nivel 1).');
        await loadVerifications();
      });

      const rejectBtn = document.createElement('button');
      rejectBtn.type = 'button';
      rejectBtn.className = 'mac-btn mac-btn-secondary mac-btn-sm';
      rejectBtn.textContent = 'Rechazar';
      rejectBtn.addEventListener('click', async () => {
        const reason = window.prompt('Motivo del rechazo (opcional):', '') ?? null;
        if (reason === null) return;
        const res = await apiFetch(`/api/admin/verifications/${encodeURIComponent(r.id)}/decision`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ decision: 'reject', reason }),
        });
        if (!res.ok) return showToast(res.data?.error || 'No se pudo rechazar.');
        showToast('Solicitud rechazada.');
        await loadVerifications();
      });
      tdAct.append(approveBtn, document.createTextNode(' '), rejectBtn);
    } else {
      tdAct.textContent = r.reviewedBy ? `Por ${r.reviewedBy}` : '—';
    }

    tr.append(tdStore, tdMethod, tdData, tdDate, tdStatus, tdAct);
    els.verificationsTbody.appendChild(tr);
  }
  updateLastRefreshedLabel();
}

async function loadPendingVerificationsBadge() {
  const { ok, data } = await apiFetch('/api/admin/verifications?status=pending_review&limit=100');
  if (ok && data?.ok && els.verificationsBadge) {
    els.verificationsBadge.textContent = String((data.requests || []).length);
  }
}

async function loadAudit({ isStale = () => false } = {}) {
  if (!can('audit:read')) return;
  const { ok, data } = await apiFetch('/api/admin/audit?limit=150');
  if (isStale()) return;
  if (!ok || !data?.ok) {
    showToast(data?.error || 'No se pudo cargar la auditoría.');
    return;
  }
  els.auditTbody.textContent = '';
  for (const log of data.logs || []) {
    const tr = document.createElement('tr');
    const c1 = document.createElement('td');
    c1.textContent = fmtDate(log.createdAt);
    const c2 = document.createElement('td');
    c2.appendChild(makeBadge(log.action, log.action.includes('denied') ? 'enterprise' : ''));
    const c3 = document.createElement('td');
    c3.textContent = log.actorEmail || '—';
    const c4 = document.createElement('td');
    c4.textContent = log.target || '—';
    const c5 = document.createElement('td');
    c5.textContent = log.details && Object.keys(log.details).length > 0 ? JSON.stringify(log.details) : '—';
    tr.append(c1, c2, c3, c4, c5);
    els.auditTbody.appendChild(tr);
  }
  updateLastRefreshedLabel();
}

function showGate() {
  stopAutoRefresh();
  refreshSeq += 1;
  isRefreshingView = false;
  activeAdmin = null;
  els.shell.classList.add('hidden');
  els.gate.classList.remove('hidden');
}

function showShell(admin) {
  activeAdmin = admin;
  els.gate.classList.add('hidden');
  els.shell.classList.remove('hidden');
  els.roleBadge.textContent = `Rol: ${admin.role.toUpperCase()}`;
  els.identityLabel.textContent = admin.email;
  els.navIam.classList.toggle('hidden', !can('admins:manage'));
  els.navAudit.classList.toggle('hidden', !can('audit:read'));
  updateAutoRefreshButton();
  setAdminView(activeView);
  loadPendingVerificationsBadge();
  startAutoRefresh();
}

async function verifyAdminSession() {
  if (verifyingSession) return;
  const user = adminAuth.getCurrentUser();
  if (!user) {
    showGate();
    return;
  }
  verifyingSession = true;
  try {
    const { ok, data } = await apiFetch('/api/admin/me');
    if (!ok || !data?.ok || !data?.admin) {
      const msg = data?.error || 'Tu cuenta de Google no está autorizada para acceder al panel de administración.';
      await adminAuth.signOutUser();
      showGate();
      showGateError(msg);
      return;
    }
    showGateError('');
    showShell(data.admin);
  } finally {
    verifyingSession = false;
  }
}

async function boot() {
  try {
    applyTheme(localStorage.getItem(THEME_STORAGE_KEY) || 'chaos');
  } catch {
    applyTheme('chaos');
  }

  els.gateThemeBtn?.addEventListener('click', toggleTheme);
  els.themeBtn?.addEventListener('click', toggleTheme);
  els.refreshBtn?.addEventListener('click', refreshActiveView);
  els.autoRefreshBtn?.addEventListener('click', () => {
    autoRefreshEnabled = !autoRefreshEnabled;
    updateAutoRefreshButton();
    if (autoRefreshEnabled) {
      startAutoRefresh();
    } else {
      stopAutoRefresh();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopAutoRefresh();
    } else if (activeAdmin && autoRefreshEnabled) {
      if (
        (activeView === 'overview' || activeView === 'costs') &&
        Date.now() - lastUpdatedAtMs >= AUTO_REFRESH_INTERVAL_MS
      ) {
        refreshActiveView();
      }
      startAutoRefresh();
    }
  });
  els.gotoUsersBtn?.addEventListener('click', () => setAdminView('users'));
  els.userDialogClose?.addEventListener('click', () => els.userDialog.close());
  els.serviceClose?.addEventListener('click', closeServiceDialog);
  els.openAddServiceBtn?.addEventListener('click', () => openServiceDialog(null));
  els.serviceDialog?.addEventListener('cancel', () => {
    editingServiceId = '';
  });

  for (const btn of document.querySelectorAll('[data-admin-view]')) {
    btn.addEventListener('click', () => setAdminView(btn.getAttribute('data-admin-view')));
  }

  els.usersSearch?.addEventListener('input', renderUsersTable);
  els.usersTierFilter?.addEventListener('change', renderUsersTable);
  els.usersSort?.addEventListener('change', renderUsersTable);
  els.verificationsStatusFilter?.addEventListener('change', () => loadVerifications());

  els.userMetaForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!selectedUserUid) return;
    const res = await apiFetch(`/api/admin/users/${encodeURIComponent(selectedUserUid)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        planTier: els.metaPlanTier.value || null,
        status: els.metaStatus.value,
        adminNote: els.metaNote.value,
      }),
    });
    if (res.ok) {
      showToast('Cuenta actualizada.');
      els.userDialog.close();
      await loadUsers();
    } else {
      showToast(res.data?.error || 'No se pudo guardar.');
    }
  });

  els.iamForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showIamMsg('');
    const res = await apiFetch('/api/admin/iam', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: els.iamEmail.value.trim(),
        displayName: els.iamName.value.trim(),
        role: els.iamRole.value,
      }),
    });
    if (!res.ok) {
      showIamMsg(res.data?.error || 'No se pudo autorizar el correo.', true);
      return;
    }
    els.iamEmail.value = '';
    els.iamName.value = '';
    showIamMsg('Administrador autorizado.', false);
    await loadIam();
  });

  els.serviceForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const isEditing = Boolean(editingServiceId);
    const url = isEditing
      ? `/api/admin/services/${encodeURIComponent(editingServiceId)}`
      : '/api/admin/services';
    const res = await apiFetch(url, {
      method: isEditing ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: els.svcName.value.trim(),
        category: els.svcCategory.value,
        monthlyCostUsd: els.svcCost.value === '' ? null : Number(els.svcCost.value),
        currency: els.svcCurrency.value,
        monthlyUsageLabel: els.svcUsage.value.trim(),
        consoleUrl: els.svcUrl.value.trim(),
        notes: els.svcNotes.value.trim(),
      }),
    });
    if (!res.ok) {
      showToast(res.data?.error || 'No se pudo guardar el servicio.');
      return;
    }
    closeServiceDialog();
    showToast(isEditing ? 'Servicio actualizado.' : 'Servicio integrado.');
    await loadCosts();
  });

  els.logoutBtn?.addEventListener('click', async () => {
    await adminAuth.signOutUser();
    showGate();
    showGateError('');
  });

  const configRes = await fetch('/api/config', { headers: { Accept: 'application/json' } }).catch(() => null);
  const config = configRes && configRes.ok ? await configRes.json().catch(() => null) : null;
  if (!config || !config.firebase) {
    els.googleBtn.disabled = true;
    showGateError('Autenticación de Google no configurada en este entorno.');
    return;
  }

  adminAuth.onAuthUserChanged((user) => {
    if (user) verifyAdminSession();
    else showGate();
  });

  await adminAuth.initFirebaseAuth(config.firebase);

  els.googleBtn?.addEventListener('click', async () => {
    showGateError('');
    try {
      await adminAuth.signInWithGoogle({ promptSelectAccount: true });
    } catch (err) {
      showGateError(formatAuthError(err));
    }
  });
}

boot();
