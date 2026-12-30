import crypto from 'node:crypto';

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const ADMIN_ROLES = ['owner', 'admin', 'viewer'];
export const WORKSPACE_ROLES = ['editor', 'viewer'];
export const PLAN_TIERS = ['free', 'pro', 'enterprise'];
export const ACCOUNT_STATUSES = ['active', 'review', 'suspended'];

export const ROLE_PERMISSIONS = {
  owner: [
    'stats:read',
    'costs:read',
    'users:read',
    'users:manage',
    'admins:manage',
    'audit:read',
  ],
  admin: [
    'stats:read',
    'costs:read',
    'users:read',
    'users:manage',
    'audit:read',
  ],
  viewer: ['stats:read', 'costs:read', 'users:read'],
};

export const DEFAULT_PLAN_THRESHOLDS = {
  pro: {
    tournaments: 8,
    players: 120,
    prizeVolume: 1500,
    members: 2,
  },
  enterprise: {
    tournaments: 30,
    players: 500,
    prizeVolume: 8000,
    members: 5,
  },
};

// Public GCP pay-as-you-go reference unit prices (USD, approx. europe-southwest1 / multi-region)
// Used ONLY as transparent fallback estimates when Cloud Billing BigQuery export is not configured.
export const GCP_REFERENCE_PRICING = {
  cloudRun: {
    freeRequestsPerMonth: 2_000_000,
    usdPerMillionRequests: 0.4,
    freeVcpuSecondsPerMonth: 180_000,
    usdPerVcpuSecond: 0.000024,
  },
  firestore: {
    freeReadsPerMonth: 1_500_000,
    usdPer100kReads: 0.06,
    freeWritesPerMonth: 600_000,
    usdPer100kWrites: 0.18,
    freeStorageGiB: 1,
    usdPerGiBMonth: 0.18,
  },
  firebaseAuth: {
    freeMau: 50_000,
    usdPerExtraMau: 0.0055,
  },
};

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

export function isValidEmail(email) {
  const norm = normalizeEmail(email);
  return norm.length >= 5 && norm.length <= 160 && EMAIL_RE.test(norm);
}

export function emailToDocId(email) {
  const norm = normalizeEmail(email);
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 32);
}

export function hasPermission(role, permission) {
  const perms = ROLE_PERMISSIONS[String(role || '').toLowerCase()] || [];
  return perms.includes(permission);
}

export function getPermissionsForRole(role) {
  return [...(ROLE_PERMISSIONS[String(role || '').toLowerCase()] || [])];
}

function parseEmailListFromRaw(raw) {
  const set = new Set();
  for (const part of String(raw || '').split(',')) {
    const email = normalizeEmail(part);
    if (isValidEmail(email)) set.add(email);
  }
  return Array.from(set).sort();
}

export function parseOwnerEmailsFromEnv(env = process.env) {
  return parseEmailListFromRaw(env.ADMIN_OWNER_EMAILS);
}

export function parsePlayerAllowedEmailsFromEnv(env = process.env) {
  return parseEmailListFromRaw(env.PLAYER_ALLOWED_EMAILS);
}

export function suggestPlanTier(metrics = {}, thresholds = DEFAULT_PLAN_THRESHOLDS) {
  const tournaments = Number(metrics.tournamentsCount) || 0;
  const players = Number(metrics.totalPlayers) || 0;
  const prizeVolume = Number(metrics.totalPrizeMarketVolume) || 0;
  const members = Number(metrics.membersCount) || 0;

  const ent = thresholds.enterprise;
  if (
    tournaments >= ent.tournaments ||
    players >= ent.players ||
    prizeVolume >= ent.prizeVolume ||
    members >= ent.members
  ) {
    return { tier: 'enterprise', reason: buildPlanReason(metrics, ent, 'Enterprise') };
  }

  const pro = thresholds.pro;
  if (
    tournaments >= pro.tournaments ||
    players >= pro.players ||
    prizeVolume >= pro.prizeVolume ||
    members >= pro.members
  ) {
    return { tier: 'pro', reason: buildPlanReason(metrics, pro, 'Pro') };
  }

  return { tier: 'free', reason: 'Dentro de los umbrales base' };
}

function buildPlanReason(metrics, threshold, label) {
  const hits = [];
  if ((Number(metrics.tournamentsCount) || 0) >= threshold.tournaments) {
    hits.push(`${metrics.tournamentsCount} torneos`);
  }
  if ((Number(metrics.totalPlayers) || 0) >= threshold.players) {
    hits.push(`${metrics.totalPlayers} jugadores`);
  }
  if ((Number(metrics.totalPrizeMarketVolume) || 0) >= threshold.prizeVolume) {
    hits.push(`${Math.round(metrics.totalPrizeMarketVolume)} vol. premios`);
  }
  if ((Number(metrics.membersCount) || 0) >= threshold.members) {
    hits.push(`${metrics.membersCount} colaboradores`);
  }
  return `Sugerido ${label} (${hits.join(', ')})`;
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function estimateItemPrizeVolume(item = {}) {
  const mPrizeMarket = Number(item.metrics?.prizeMarket);
  const mPrizeCost = Number(item.metrics?.prizeCost);
  if (Number.isFinite(mPrizeMarket) && mPrizeMarket > 0) {
    return {
      market: round2(mPrizeMarket),
      cost: Number.isFinite(mPrizeCost) && mPrizeCost >= 0 ? round2(mPrizeCost) : round2(mPrizeMarket),
    };
  }
  const directMarket = Number(item.prizeMarketTotal);
  const directCost = Number(item.prizeCostTotal);
  if (Number.isFinite(directMarket) && directMarket > 0) {
    return {
      market: round2(directMarket),
      cost: Number.isFinite(directCost) && directCost >= 0 ? round2(directCost) : round2(directMarket),
    };
  }
  const prizes = Array.isArray(item.config?.prizes) ? item.config.prizes : [];
  let market = 0;
  let cost = 0;
  for (const p of prizes) {
    if (!p || typeof p !== 'object') continue;
    const qty = Math.max(1, Number(p.qty) || 1);
    const face = Number(p.faceValue ?? p.marketValue ?? p.unitMarketPrice ?? p.manualPrice ?? 0) || 0;
    const unitCost =
      Number(p.manualCost ?? p.manualPrice ?? (p.storeMarginPct ? face * (1 - Number(p.storeMarginPct) / 100) : face)) || 0;
    market += face * qty;
    cost += unitCost * qty;
  }
  const fallbackCost = Number(item.metrics?.totalCost ?? item.totalCost) || 0;
  if (market === 0 && fallbackCost > 0) {
    return { market: round2(fallbackCost), cost: round2(fallbackCost) };
  }
  return { market: round2(market), cost: round2(cost) };
}

export function extractTournamentStats(item = {}) {
  const players = Number(item.actualPlayers ?? item.config?.players ?? item.players) || 0;
  const revenue = Number(item.metrics?.actualRevenue ?? item.totalRevenue) || 0;
  const cost = Number(item.metrics?.totalCost ?? item.totalCost) || 0;
  const netProfit = Number(item.metrics?.netProfit ?? item.netProfit) || 0;
  const deadStockCost = Number(item.metrics?.deadStockLiquidatedCost ?? item.deadStockCost) || 0;
  const prizeVol = estimateItemPrizeVolume(item);
  return {
    players,
    revenue,
    cost,
    netProfit,
    deadStockCost,
    prizeMarket: prizeVol.market,
    prizeCost: prizeVol.cost,
  };
}

export function computeUserConsumption(user = {}, tournaments = [], members = []) {
  const byFormat = {};
  const byCurrency = {};
  const totalsByCurrency = {};
  let totalPlayers = 0;
  let totalRevenue = 0;
  let totalCost = 0;
  let totalNetProfit = 0;
  let totalPrizeMarketVolume = 0;
  let totalPrizeCostVolume = 0;
  let totalDeadStockCost = 0;
  let lastTournamentAt = '';
  let storageBytes = JSON.stringify(user || {}).length;

  for (const t of tournaments) {
    const st = extractTournamentStats(t);
    totalPlayers += st.players;
    totalRevenue += st.revenue;
    totalCost += st.cost;
    totalNetProfit += st.netProfit;
    totalDeadStockCost += st.deadStockCost;
    totalPrizeMarketVolume += st.prizeMarket;
    totalPrizeCostVolume += st.prizeCost;

    const fmt = String(t.format || 'commander').toLowerCase();
    byFormat[fmt] = (byFormat[fmt] || 0) + 1;

    const cur = String(t.currency || 'eur').toLowerCase();
    byCurrency[cur] = (byCurrency[cur] || 0) + 1;
    if (!totalsByCurrency[cur]) {
      totalsByCurrency[cur] = { tournaments: 0, revenue: 0, cost: 0, netProfit: 0, prizeMarketVolume: 0 };
    }
    const cBucket = totalsByCurrency[cur];
    cBucket.tournaments += 1;
    cBucket.revenue = round2(cBucket.revenue + st.revenue);
    cBucket.cost = round2(cBucket.cost + st.cost);
    cBucket.netProfit = round2(cBucket.netProfit + st.netProfit);
    cBucket.prizeMarketVolume = round2(cBucket.prizeMarketVolume + st.prizeMarket);

    const dt = String(t.playedAt || t.createdAt || '');
    if (dt && dt > lastTournamentAt) lastTournamentAt = dt;

    storageBytes += JSON.stringify(t || {}).length;
  }

  for (const m of members) {
    storageBytes += JSON.stringify(m || {}).length;
  }

  const primaryCurrency =
    Object.entries(byCurrency).sort((a, b) => b[1] - a[1])[0]?.[0]?.toUpperCase() || 'EUR';

  const metrics = {
    uid: String(user.uid || ''),
    email: String(user.email || ''),
    displayName: String(user.displayName || ''),
    updatedAt: user.updatedAt || null,
    lastTournamentAt: lastTournamentAt || null,
    tournamentsCount: tournaments.length,
    totalPlayers: Math.round(totalPlayers),
    totalRevenue: round2(totalRevenue),
    totalCost: round2(totalCost),
    totalNetProfit: round2(totalNetProfit),
    totalPrizeMarketVolume: round2(totalPrizeMarketVolume),
    totalPrizeCostVolume: round2(totalPrizeCostVolume),
    totalDeadStockCost: round2(totalDeadStockCost),
    membersCount: members.length,
    primaryCurrency,
    formats: byFormat,
    currencies: byCurrency,
    totalsByCurrency,
    storageBytes,
    adminMeta: user.adminMeta || { planTier: null, status: 'active', adminNote: '' },
  };

  metrics.suggestedPlan = suggestPlanTier(metrics);
  return metrics;
}

export function computeGlobalAdminStats({
  users = [],
  tournamentsByUser = new Map(),
  membersByUser = new Map(),
  admins = [],
} = {}) {
  const userSummaries = [];
  const byFormatMap = new Map();
  const byMonthMap = new Map();
  const byCurrencyMap = new Map();
  const planCounts = { free: 0, pro: 0, enterprise: 0 };

  let totalTournaments = 0;
  let totalPlayers = 0;
  let totalRevenue = 0;
  let totalCost = 0;
  let totalNetProfit = 0;
  let totalPrizeMarketVolume = 0;
  let totalPrizeCostVolume = 0;
  let totalMembers = 0;
  let totalStorageBytes = 0;

  for (const user of users) {
    const uid = String(user.uid || '');
    const tournaments = tournamentsByUser.get(uid) || [];
    const members = membersByUser.get(uid) || [];
    const summary = computeUserConsumption(user, tournaments, members);
    userSummaries.push(summary);

    totalTournaments += summary.tournamentsCount;
    totalPlayers += summary.totalPlayers;
    totalRevenue += summary.totalRevenue;
    totalCost += summary.totalCost;
    totalNetProfit += summary.totalNetProfit;
    totalPrizeMarketVolume += summary.totalPrizeMarketVolume;
    totalPrizeCostVolume += summary.totalPrizeCostVolume;
    totalMembers += summary.membersCount;
    totalStorageBytes += summary.storageBytes;

    const effectiveTier = summary.adminMeta?.planTier || summary.suggestedPlan.tier;
    if (effectiveTier in planCounts) planCounts[effectiveTier] += 1;

    for (const t of tournaments) {
      const st = extractTournamentStats(t);
      const fmt = String(t.format || 'commander').toLowerCase();
      if (!byFormatMap.has(fmt)) {
        byFormatMap.set(fmt, { format: fmt, tournaments: 0, players: 0, revenue: 0, prizeVolume: 0 });
      }
      const f = byFormatMap.get(fmt);
      f.tournaments += 1;
      f.players += st.players;
      f.revenue = round2(f.revenue + st.revenue);
      f.prizeVolume = round2(f.prizeVolume + st.prizeMarket);

      const cur = String(t.currency || 'eur').toLowerCase();
      if (!byCurrencyMap.has(cur)) {
        byCurrencyMap.set(cur, { currency: cur.toUpperCase(), tournaments: 0, players: 0, revenue: 0, cost: 0, netProfit: 0, prizeMarketVolume: 0 });
      }
      const cb = byCurrencyMap.get(cur);
      cb.tournaments += 1;
      cb.players += st.players;
      cb.revenue = round2(cb.revenue + st.revenue);
      cb.cost = round2(cb.cost + st.cost);
      cb.netProfit = round2(cb.netProfit + st.netProfit);
      cb.prizeMarketVolume = round2(cb.prizeMarketVolume + st.prizeMarket);

      const month = String(t.playedAt || '').slice(0, 7);
      if (month) {
        if (!byMonthMap.has(month)) {
          byMonthMap.set(month, { month, tournaments: 0, players: 0, revenue: 0, prizeVolume: 0 });
        }
        const m = byMonthMap.get(month);
        m.tournaments += 1;
        m.players += st.players;
        m.revenue = round2(m.revenue + st.revenue);
        m.prizeVolume = round2(m.prizeVolume + st.prizeMarket);
      }
    }
  }

  userSummaries.sort((a, b) => {
    if (b.tournamentsCount !== a.tournamentsCount) return b.tournamentsCount - a.tournamentsCount;
    return b.totalPrizeMarketVolume - a.totalPrizeMarketVolume;
  });

  const byCurrency = Array.from(byCurrencyMap.values()).sort((a, b) => b.tournaments - a.tournaments);
  const primaryCurrency = byCurrency[0]?.currency || 'EUR';

  return {
    totals: {
      users: users.length,
      tournaments: totalTournaments,
      players: Math.round(totalPlayers),
      revenue: round2(totalRevenue),
      cost: round2(totalCost),
      netProfit: round2(totalNetProfit),
      prizeMarketVolume: round2(totalPrizeMarketVolume),
      prizeCostVolume: round2(totalPrizeCostVolume),
      iamMembers: totalMembers,
      admins: admins.length,
      storageBytes: totalStorageBytes,
      primaryCurrency,
      hasMixedCurrencies: byCurrency.length > 1,
      planDistribution: planCounts,
    },
    byCurrency,
    byFormat: Array.from(byFormatMap.values()).sort((a, b) => b.tournaments - a.tournaments),
    byMonth: Array.from(byMonthMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
    topUsers: userSummaries.slice(0, 10),
    users: userSummaries,
  };
}

export function getDefaultServiceLinks(projectId = '', env = process.env) {
  const pid = encodeURIComponent(projectId || '');
  const q = pid ? `?project=${pid}` : '';
  const region = encodeURIComponent(String(env.CLOUD_RUN_REGION || 'europe-southwest1').trim() || 'europe-southwest1');
  const serviceName = encodeURIComponent(String(env.CLOUD_RUN_SERVICE || 'topcut').trim() || 'topcut');
  return {
    billing: `https://console.cloud.google.com/billing${q}`,
    cloudRun: `https://console.cloud.google.com/run${q}`,
    cloudRunMetrics: `https://console.cloud.google.com/run/detail/${region}/${serviceName}/metrics${q}`,
    firestoreUsage: projectId
      ? `https://console.firebase.google.com/project/${pid}/firestore/usage`
      : 'https://console.firebase.google.com/',
    firebaseAuth: projectId
      ? `https://console.firebase.google.com/project/${pid}/authentication/users`
      : 'https://console.firebase.google.com/',
    monitoring: `https://console.cloud.google.com/monitoring${q}`,
    bigQuery: `https://console.cloud.google.com/bigquery${q}`,
    scryfallStatus: 'https://scryfall.com/docs/api',
    edhrec: 'https://edhrec.com/',
  };
}

export function parseExtraServicesFromEnv(env = process.env) {
  const raw = String(env.ADMIN_EXTRA_SERVICES || '').trim();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s) => s && typeof s === 'object' && s.name)
      .map((s, idx) => {
        const hasCost = s.monthlyCostUsd !== null && s.monthlyCostUsd !== undefined && s.monthlyCostUsd !== '';
        const parsedCost = hasCost && Number.isFinite(Number(s.monthlyCostUsd)) ? Math.max(0, Number(s.monthlyCostUsd)) : null;
        return {
          id: String(s.id || `env-svc-${idx}`),
          name: String(s.name).slice(0, 80),
          category: String(s.category || 'external-api').slice(0, 40),
          monthlyCostUsd: parsedCost,
          currency: String(s.currency || 'USD').trim().slice(0, 8).toUpperCase() || 'USD',
          monthlyUsageLabel: String(s.monthlyUsageLabel || '').slice(0, 100),
          consoleUrl: sanitizeExternalUrl(s.consoleUrl),
          source: parsedCost != null ? 'configured' : 'link-only',
          notes: String(s.notes || '').slice(0, 200),
        };
      });
  } catch {
    return [];
  }
}

export function sanitizeExternalUrl(val) {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : '';
  } catch {
    return '';
  }
}

async function defaultGetAccessToken() {
  try {
    const { applicationDefault } = await import('firebase-admin/app');
    const cred = applicationDefault();
    if (!cred || typeof cred.getAccessToken !== 'function') return '';
    const token = await cred.getAccessToken();
    return token?.access_token || '';
  } catch {
    return '';
  }
}

async function fetchWithTimeout(fetchImpl, url, options = {}, timeoutMs = 3500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function queryBigQueryBilling({
  env = process.env,
  accessToken = '',
  fetchImpl = fetch,
} = {}) {
  const bqProject = String(env.BILLING_BIGQUERY_PROJECT || env.GOOGLE_CLOUD_PROJECT || '').trim();
  const dataset = String(env.BILLING_BIGQUERY_DATASET || '').trim();
  const table = String(env.BILLING_BIGQUERY_TABLE || '').trim();

  if (!bqProject || !dataset || !table) {
    return { available: false, reason: 'BILLING_BIGQUERY_DATASET/TABLE no configurado' };
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(bqProject) || !/^[a-zA-Z0-9_]+$/.test(dataset) || !/^[a-zA-Z0-9_$-]+$/.test(table)) {
    return { available: false, reason: 'Identificador de BigQuery inválido' };
  }
  if (!accessToken) {
    return { available: false, reason: 'Sin token de credenciales GCP (ADC)' };
  }

  const now = new Date();
  const monthPrefix = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const query = [
    'SELECT service.description AS service_name,',
    'SUM(cost) + SUM(IFNULL((SELECT SUM(c.amount) FROM UNNEST(credits) c), 0)) AS net_cost,',
    'ANY_VALUE(currency) AS currency',
    `FROM \`${bqProject}.${dataset}.${table}\``,
    `WHERE invoice.month = '${monthPrefix}'`,
    'GROUP BY service_name',
    'ORDER BY net_cost DESC',
    'LIMIT 50',
  ].join(' ');

  try {
    const res = await fetchWithTimeout(
      fetchImpl,
      `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(bqProject)}/queries`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query, useLegacySql: false, timeoutMs: 3000 }),
      },
      4000
    );
    if (!res.ok) {
      return { available: false, reason: `BigQuery API HTTP ${res.status}` };
    }
    const json = await res.json();
    const rows = Array.isArray(json.rows) ? json.rows : [];
    const services = rows.map((r) => ({
      serviceName: String(r.f?.[0]?.v || 'Otro'),
      netCost: round2(Number(r.f?.[1]?.v || 0)),
      currency: String(r.f?.[2]?.v || 'EUR'),
    }));
    const total = round2(services.reduce((acc, s) => acc + s.netCost, 0));
    const currency = services[0]?.currency || 'EUR';
    return { available: true, currency, total, month: monthPrefix, services };
  } catch (err) {
    return { available: false, reason: `BigQuery no alcanzable: ${err?.message || 'timeout'}` };
  }
}

export async function queryCloudMonitoringMetrics({
  projectId = '',
  accessToken = '',
  fetchImpl = fetch,
} = {}) {
  if (!projectId) {
    return { available: false, reason: 'GOOGLE_CLOUD_PROJECT no definido' };
  }
  if (!accessToken) {
    return { available: false, reason: 'Sin token de credenciales GCP (ADC)' };
  }

  const end = new Date();
  const start = new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
  const qs = (filter) =>
    new URLSearchParams({
      filter,
      'interval.startTime': start.toISOString(),
      'interval.endTime': end.toISOString(),
      'aggregation.alignmentPeriod': `${30 * 24 * 60 * 60}s`,
      'aggregation.perSeriesAligner': 'ALIGN_SUM',
    }).toString();

  async function sumMetric(filter) {
    const url = `https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(projectId)}/timeSeries?${qs(filter)}`;
    const res = await fetchWithTimeout(fetchImpl, url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const json = await res.json();
    let total = 0;
    for (const ts of json.timeSeries || []) {
      for (const pt of ts.points || []) {
        const val = pt.value?.int64Value ?? pt.value?.doubleValue ?? 0;
        total += Number(val) || 0;
      }
    }
    return total;
  }

  try {
    const [cloudRunRequests, cloudRunBillableSeconds, firestoreReads, firestoreWrites] = await Promise.all([
      sumMetric('metric.type="run.googleapis.com/request_count"'),
      sumMetric('metric.type="run.googleapis.com/container/billable_instance_time"'),
      sumMetric('metric.type="firestore.googleapis.com/document/read_count"'),
      sumMetric('metric.type="firestore.googleapis.com/document/write_count"'),
    ]);

    if (
      cloudRunRequests === null &&
      cloudRunBillableSeconds === null &&
      firestoreReads === null &&
      firestoreWrites === null
    ) {
      return { available: false, reason: 'Sin permisos de Monitoring Viewer o sin métricas aún' };
    }
    return {
      available: true,
      windowDays: 30,
      cloudRunRequests: cloudRunRequests ?? null,
      cloudRunBillableSeconds: cloudRunBillableSeconds ?? null,
      firestoreReads: firestoreReads ?? null,
      firestoreWrites: firestoreWrites ?? null,
    };
  } catch (err) {
    return { available: false, reason: `Monitoring API no disponible: ${err?.message || 'timeout'}` };
  }
}

export function estimateFirestoreCostUsd({ storageBytes = 0, reads = 0, writes = 0 } = {}) {
  const p = GCP_REFERENCE_PRICING.firestore;
  const gib = (Number(storageBytes) || 0) / (1024 ** 3);
  const billableReads = Math.max(0, (Number(reads) || 0) - p.freeReadsPerMonth);
  const billableWrites = Math.max(0, (Number(writes) || 0) - p.freeWritesPerMonth);
  const billableGib = Math.max(0, gib - p.freeStorageGiB);

  const cost =
    (billableReads / 100_000) * p.usdPer100kReads +
    (billableWrites / 100_000) * p.usdPer100kWrites +
    billableGib * p.usdPerGiBMonth;
  return round2(cost);
}

export function estimateCloudRunCostUsd({ requests = 0, billableVcpuSeconds = 0 } = {}) {
  const p = GCP_REFERENCE_PRICING.cloudRun;
  const billableReq = Math.max(0, (Number(requests) || 0) - p.freeRequestsPerMonth);
  const billableSec = Math.max(0, (Number(billableVcpuSeconds) || 0) - p.freeVcpuSecondsPerMonth);
  return round2(
    (billableReq / 1_000_000) * p.usdPerMillionRequests +
      billableSec * p.usdPerVcpuSecond
  );
}

export async function aggregateServiceCosts({
  env = process.env,
  globalTotals = {},
  customServices = [],
  fetchImpl = fetch,
  tokenProvider = defaultGetAccessToken,
} = {}) {
  const projectId = String(env.GOOGLE_CLOUD_PROJECT || env.FIREBASE_PROJECT_ID || '').trim();
  const links = getDefaultServiceLinks(projectId, env);
  const envServices = parseExtraServicesFromEnv(env);
  const hasBillingConfig = Boolean(env.BILLING_BIGQUERY_DATASET && env.BILLING_BIGQUERY_TABLE);
  const shouldFetchToken = Boolean(projectId || hasBillingConfig);
  const accessToken = shouldFetchToken ? await tokenProvider().catch(() => '') : '';

  const [billing, monitoring] = await Promise.all([
    queryBigQueryBilling({ env, accessToken, fetchImpl }),
    queryCloudMonitoringMetrics({ projectId, accessToken, fetchImpl }),
  ]);

  const billingByName = new Map();
  if (billing.available) {
    for (const row of billing.services) {
      billingByName.set(row.serviceName.toLowerCase(), row);
    }
  }

  const findLiveBill = (needles) => {
    if (!billing.available) return null;
    for (const [name, row] of billingByName.entries()) {
      if (needles.some((n) => name.includes(n))) return row;
    }
    return null;
  };

  const cloudRunBill = findLiveBill(['cloud run']);
  const firestoreBill = findLiveBill(['firestore', 'datastore']);
  const authBill = findLiveBill(['identity platform', 'firebase auth']);

  const storageBytes = Number(globalTotals.storageBytes) || 0;
  const usersCount = Number(globalTotals.users) || 0;
  const tournamentsCount = Number(globalTotals.tournaments) || 0;

  const estReads =
    monitoring.available && monitoring.firestoreReads !== null
      ? monitoring.firestoreReads
      : usersCount * 25 + tournamentsCount * 10;
  const estWrites =
    monitoring.available && monitoring.firestoreWrites !== null
      ? monitoring.firestoreWrites
      : usersCount * 4 + tournamentsCount * 2;
  const estRequests =
    monitoring.available && monitoring.cloudRunRequests !== null
      ? monitoring.cloudRunRequests
      : 0;
  const estBillableSeconds =
    monitoring.available && monitoring.cloudRunBillableSeconds !== null
      ? monitoring.cloudRunBillableSeconds
      : 0;

  const cloudRunCost = cloudRunBill
    ? cloudRunBill.netCost
    : estimateCloudRunCostUsd({ requests: estRequests, billableVcpuSeconds: estBillableSeconds });
  const firestoreCost = firestoreBill
    ? firestoreBill.netCost
    : estimateFirestoreCostUsd({ storageBytes, reads: estReads, writes: estWrites });
  const authCost = authBill
    ? authBill.netCost
    : round2(
        Math.max(0, usersCount - GCP_REFERENCE_PRICING.firebaseAuth.freeMau) *
          GCP_REFERENCE_PRICING.firebaseAuth.usdPerExtraMau
      );

  const cloudRunUsageParts = [];
  if (monitoring.available && monitoring.cloudRunRequests !== null) {
    cloudRunUsageParts.push(`${Math.round(monitoring.cloudRunRequests).toLocaleString('es-ES')} peticiones / 30d`);
  }
  if (monitoring.available && monitoring.cloudRunBillableSeconds !== null) {
    cloudRunUsageParts.push(`${Math.round(monitoring.cloudRunBillableSeconds).toLocaleString('es-ES')} s facturables`);
  }

  const services = [
    {
      id: 'cloud-run',
      name: `Cloud Run (${String(env.CLOUD_RUN_SERVICE || 'topcut').trim() || 'topcut'})`,
      category: 'compute',
      monthlyCost: cloudRunCost,
      currency: cloudRunBill?.currency || 'USD',
      source: cloudRunBill ? 'live-billing' : monitoring.available ? 'live-metrics-estimated' : 'link-only',
      usageLabel:
        cloudRunUsageParts.length > 0
          ? cloudRunUsageParts.join(' · ')
          : 'Sin métricas en vivo (requiere BigQuery / Monitoring)',
      consoleUrl: links.cloudRunMetrics,
      notes: cloudRunBill
        ? 'Facturación real importada de BigQuery Billing Export.'
        : 'Sin exportación BigQuery configurada; consulta el coste real en Cloud Billing.',
    },
    {
      id: 'cloud-firestore',
      name: 'Cloud Firestore',
      category: 'database',
      monthlyCost: firestoreCost,
      currency: firestoreBill?.currency || 'USD',
      source: firestoreBill
        ? 'live-billing'
        : monitoring.available && monitoring.firestoreReads !== null
          ? 'live-metrics-estimated'
          : 'estimated',
      usageLabel: `${usersCount} cuentas · ${tournamentsCount} torneos · ${round2(storageBytes / 1024)} KB aprox.`,
      consoleUrl: links.firestoreUsage,
      notes: firestoreBill
        ? 'Facturación real importada de BigQuery Billing Export.'
        : monitoring.available && monitoring.firestoreReads !== null
          ? `Basado en ${Math.round(estReads)} lecturas y ${Math.round(estWrites)} escrituras (30d).`
          : 'Estimado por tamaño y documentos reales en Firestore (capa gratuita aplicada).',
    },
    {
      id: 'firebase-auth',
      name: 'Firebase Authentication',
      category: 'auth',
      monthlyCost: authCost,
      currency: authBill?.currency || 'USD',
      source: authBill ? 'live-billing' : 'estimated',
      usageLabel: `${usersCount} usuarios registrados (gratis hasta 50.000 MAU)`,
      consoleUrl: links.firebaseAuth,
      notes: authBill
        ? 'Facturación real importada de BigQuery Billing Export.'
        : 'Dentro del nivel gratuito salvo que supere 50.000 MAU.',
    },
    {
      id: 'scryfall-api',
      name: 'Scryfall API',
      category: 'external-api',
      monthlyCost: 0,
      currency: 'USD',
      source: 'link-only',
      usageLabel: 'API pública gratuita (precios y cartas en cliente)',
      consoleUrl: links.scryfallStatus,
      notes: 'Sin coste de facturación; sujeta a rate limits públicos de Scryfall.',
    },
    {
      id: 'edhrec-salt',
      name: 'EDHREC Salt API',
      category: 'external-api',
      monthlyCost: 0,
      currency: 'USD',
      source: 'link-only',
      usageLabel: 'Snapshot cacheado 12h en backend',
      consoleUrl: links.edhrec,
      notes: 'Sin coste de facturación; fallback local integrado en servidor.',
    },
  ];

  // Append any extra billed GCP services returned by BigQuery not already listed
  if (billing.available) {
    const knownTokens = ['cloud run', 'firestore', 'datastore', 'identity platform', 'firebase auth'];
    for (const row of billing.services) {
      const lower = row.serviceName.toLowerCase();
      if (knownTokens.some((k) => lower.includes(k))) continue;
      services.push({
        id: `bq-${lower.replace(/[^a-z0-9]+/g, '-').slice(0, 32)}`,
        name: row.serviceName,
        category: 'gcp-service',
        monthlyCost: row.netCost,
        currency: row.currency,
        source: 'live-billing',
        usageLabel: `Mes ${billing.month}`,
        consoleUrl: links.billing,
        notes: 'Servicio detectado automáticamente en BigQuery Billing Export.',
      });
    }
  }

  for (const extra of [...envServices, ...customServices]) {
    const rawConsoleUrl = sanitizeExternalUrl(extra.consoleUrl);
    const rawUsageLabel = String(extra.monthlyUsageLabel || '');
    services.push({
      id: String(extra.id || ''),
      name: String(extra.name || 'Servicio externo'),
      category: String(extra.category || 'external-api'),
      monthlyCost: extra.monthlyCostUsd != null ? round2(extra.monthlyCostUsd) : null,
      currency: String(extra.currency || 'USD').trim().toUpperCase() || 'USD',
      source: extra.source || (extra.monthlyCostUsd != null ? 'configured' : 'link-only'),
      usageLabel: rawUsageLabel || 'Sin telemetría automática',
      monthlyUsageLabel: rawUsageLabel,
      consoleUrl: rawConsoleUrl || links.billing,
      rawConsoleUrl,
      notes: String(extra.notes || ''),
      custom: Boolean(extra.custom),
    });
  }

  const primaryCurrency = billing.available ? String(billing.currency || 'EUR').toUpperCase() : 'USD';
  const totalsByCurrency = {};
  const addToCurrency = (cur, amt) => {
    const c = String(cur || primaryCurrency).toUpperCase();
    totalsByCurrency[c] = round2((totalsByCurrency[c] || 0) + (Number(amt) || 0));
  };

  if (billing.available) {
    addToCurrency(primaryCurrency, billing.total);
    for (const s of services) {
      if (s.source === 'configured' && s.monthlyCost !== null) {
        addToCurrency(s.currency, s.monthlyCost);
      }
    }
  } else {
    for (const s of services) {
      if (s.monthlyCost !== null) {
        addToCurrency(s.currency, s.monthlyCost);
      }
    }
  }

  const nonZeroCurrencies = Object.entries(totalsByCurrency)
    .filter(([, amt]) => amt > 0)
    .map(([cur]) => cur);
  const resolvedPrimaryCurrency =
    nonZeroCurrencies.length === 1 && !(totalsByCurrency[primaryCurrency] > 0)
      ? nonZeroCurrencies[0]
      : primaryCurrency;
  const totalCost = round2(totalsByCurrency[resolvedPrimaryCurrency] || 0);
  const hasMixedCurrencies = nonZeroCurrencies.length > 1;

  return {
    generatedAt: new Date().toISOString(),
    projectId: projectId || null,
    currency: resolvedPrimaryCurrency,
    totalMonthlyCost: totalCost,
    totalsByCurrency,
    hasMixedCurrencies,
    mode: billing.available ? 'live-billing' : monitoring.available ? 'live-metrics' : 'estimated',
    integrations: {
      bigQueryBilling: billing,
      cloudMonitoring: monitoring,
    },
    links,
    services,
  };
}
