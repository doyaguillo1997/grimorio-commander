import { initializeApp, applicationDefault, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';

const DEFAULT_COLLECTION = 'tournaments';
const USERS_COLLECTION = 'users';

function ensureFirebaseApp(projectId) {
  const existing = getApps();
  if (existing.length > 0) return existing[0];
  const opts = {};
  if (projectId) opts.projectId = projectId;
  // On Cloud Run (and local ADC), applicationDefault() uses attached IAM / ADC automatically.
  try {
    opts.credential = applicationDefault();
  } catch {
    // Allow fallback when ADC env is resolved implicitly by GCP runtime.
  }
  return initializeApp(opts);
}

function normalizeDoc(id, data = {}) {
  return { id: String(id), ...data };
}

function matchesSearch(item, q) {
  if (!q) return true;
  const hay = [
    item.name || '',
    item.notes || '',
    Array.isArray(item.tags) ? item.tags.join(' ') : '',
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

function computeSummary(items) {
  const byFormatMap = new Map();
  const byMonthMap = new Map();

  const emptyMetrics = () => ({
    tournaments: 0,
    totalPlayers: 0,
    totalRevenue: 0,
    totalCost: 0,
    totalNetProfit: 0,
    totalSavings: 0,
    totalDeadStockCost: 0,
  });

  const addInto = (target, item) => {
    target.tournaments += 1;
    target.totalPlayers += Number(item.players) || 0;
    target.totalRevenue += Number(item.totalRevenue) || 0;
    target.totalCost += Number(item.totalCost) || 0;
    target.totalNetProfit += Number(item.netProfit) || 0;
    target.totalSavings += Number(item.savings) || 0;
    target.totalDeadStockCost += Number(item.deadStockCost) || 0;
  };

  const totals = emptyMetrics();

  for (const item of items) {
    addInto(totals, item);

    const fmt = String(item.format || 'commander');
    if (!byFormatMap.has(fmt)) byFormatMap.set(fmt, { _id: fmt, ...emptyMetrics() });
    addInto(byFormatMap.get(fmt), item);

    const month = String(item.playedAt || '').slice(0, 7);
    if (month) {
      if (!byMonthMap.has(month)) byMonthMap.set(month, { _id: month, ...emptyMetrics() });
      addInto(byMonthMap.get(month), item);
    }
  }

  return {
    byFormat: Array.from(byFormatMap.values()).sort((a, b) => b.totalNetProfit - a.totalNetProfit),
    byMonth: Array.from(byMonthMap.values()).sort((a, b) => a._id.localeCompare(b._id)),
    totals,
  };
}

export function createFirestoreStore({ projectId } = {}) {
  const resolvedProjectId =
    projectId || process.env.GOOGLE_CLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || '';

  let db = null;
  let auth = null;
  let connected = false;

  async function connectMongo() {
    // Keep same lifecycle method name as Mongo store so server.mjs swaps cleanly.
    return connectFirestore();
  }

  async function connectFirestore() {
    try {
      const app = ensureFirebaseApp(resolvedProjectId || undefined);
      db = getFirestore(app);
      auth = getAuth(app);
      connected = true;
      return { connected: true, dbName: resolvedProjectId || 'firestore' };
    } catch (error) {
      connected = false;
      db = null;
      auth = null;
      console.warn(`[firestore] No se pudo inicializar Firestore: ${error.message}`);
      return { connected: false, dbName: resolvedProjectId || 'firestore', error: error.message };
    }
  }

  function isConnected() {
    return connected && Boolean(db);
  }

  function getDbName() {
    return resolvedProjectId || 'firestore';
  }

  function getUserDocRef(uid) {
    if (!uid) throw new Error('Usuario no autenticado');
    return db.collection(USERS_COLLECTION).doc(String(uid));
  }

  function getUserTournamentsRef(uid) {
    return getUserDocRef(uid).collection(DEFAULT_COLLECTION);
  }

  async function verifyIdToken(idToken) {
    if (!auth) throw new Error('Auth no inicializado');
    return auth.verifyIdToken(String(idToken), true);
  }

  async function getUserProfile(uid) {
    const snap = await getUserDocRef(uid).get();
    if (!snap.exists) {
      return { uid: String(uid), preferences: { theme: 'codex-dark' } };
    }
    const data = snap.data() || {};
    return {
      uid: String(uid),
      displayName: data.displayName || '',
      email: data.email || '',
      preferences: {
        theme: 'codex-dark',
        ...(data.preferences || {}),
      },
      updatedAt: data.updatedAt || null,
    };
  }

  async function upsertUserProfile(uid, patch = {}) {
    const ref = getUserDocRef(uid);
    const allowedPrefs = {};
    if (patch.preferences && typeof patch.preferences === 'object') {
      for (const [k, v] of Object.entries(patch.preferences)) {
        if (['theme', 'accent', 'customTitle', 'currency', 'defaultFormat'].includes(k)) {
          allowedPrefs[k] = typeof v === 'string' ? v.slice(0, 80) : v;
        }
      }
    }

    const payload = {
      updatedAt: new Date().toISOString(),
    };
    if (typeof patch.displayName === 'string') {
      payload.displayName = patch.displayName.trim().slice(0, 100);
    }
    if (typeof patch.email === 'string') {
      payload.email = patch.email.trim().slice(0, 160);
    }
    if (Object.keys(allowedPrefs).length > 0) {
      payload.preferences = allowedPrefs;
    }

    await ref.set(payload, { merge: true });
    return getUserProfile(uid);
  }

  async function listTournaments(
    { format, eventType, currency, from, to, q, limit = 200 } = {},
    { uid } = {}
  ) {
    if (!isConnected()) throw new Error('Firestore no disponible');
    if (!uid || typeof uid !== 'string') throw new Error('uid requerido');
    const safeLimit = Number.isFinite(Number(limit))
      ? Math.min(500, Math.max(1, Math.trunc(Number(limit))))
      : 200;

    // Query scoped strictly under users/{uid}/tournaments; avoid composite index explosion
    // by applying secondary filters in memory when needed.
    const snap = await getUserTournamentsRef(uid)
      .orderBy('playedAt', 'desc')
      .limit(Math.max(safeLimit, 500))
      .get();

    const fmt = format ? String(format).toLowerCase() : '';
    const evt = eventType ? String(eventType).toLowerCase() : '';
    const cur = currency ? String(currency).toLowerCase() : '';
    const fromStr = from ? String(from) : '';
    const toStr = to ? String(to) : '';
    const qStr = q ? String(q).trim().toLowerCase() : '';

    const items = [];
    for (const doc of snap.docs) {
      const item = normalizeDoc(doc.id, doc.data());
      if (fmt && String(item.format || '').toLowerCase() !== fmt) continue;
      if (evt && String(item.eventType || '').toLowerCase() !== evt) continue;
      if (cur && String(item.currency || '').toLowerCase() !== cur) continue;
      if (fromStr && String(item.playedAt || '') < fromStr) continue;
      if (toStr && String(item.playedAt || '') > toStr) continue;
      if (!matchesSearch(item, qStr)) continue;
      items.push(item);
      if (items.length >= safeLimit) break;
    }

    items.sort((a, b) => {
      const dateCmp = String(b.playedAt || '').localeCompare(String(a.playedAt || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

    return items;
  }

  async function insertTournament(doc, { uid } = {}) {
    if (!isConnected()) throw new Error('Firestore no disponible');
    if (!uid || typeof uid !== 'string') throw new Error('uid requerido');
    const payload = {
      ...doc,
      createdAt: new Date().toISOString(),
    };
    delete payload._id;
    delete payload.id;
    delete payload.uid;
    payload.uid = String(uid);

    const ref = await getUserTournamentsRef(uid).add(payload);
    return normalizeDoc(ref.id, payload);
  }

  async function deleteTournament(id, { uid } = {}) {
    if (!isConnected()) throw new Error('Firestore no disponible');
    if (!uid || typeof uid !== 'string') throw new Error('uid requerido');
    if (!id) return false;
    const ref = getUserTournamentsRef(uid).doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  }

  async function aggregateMongoSummary({ currency = 'eur', format, from, to } = {}, { uid } = {}) {
    if (!uid || typeof uid !== 'string') throw new Error('uid requerido');
    const items = await listTournaments({ currency, format, from, to, limit: 500 }, { uid });
    return computeSummary(items);
  }

  async function closeMongo() {
    connected = false;
    db = null;
    auth = null;
  }

  return {
    backend: 'firestore',
    connectMongo,
    connectFirestore,
    isConnected,
    getDbName,
    verifyIdToken,
    getUserProfile,
    upsertUserProfile,
    listTournaments,
    insertTournament,
    deleteTournament,
    aggregateMongoSummary,
    closeMongo,
  };
}
