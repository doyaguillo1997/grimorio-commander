import { initializeApp, applicationDefault, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import {
  ADMIN_ROLES,
  ACCOUNT_STATUSES,
  PLAN_TIERS,
  WORKSPACE_ROLES,
  emailToDocId,
  normalizeEmail,
  isValidEmail,
  sanitizeExternalUrl,
} from '../lib/admin-metrics.mjs';

const DEFAULT_COLLECTION = 'tournaments';
const USERS_COLLECTION = 'users';
const PLAYERS_COLLECTION = 'players';
const MEMBERS_COLLECTION = 'members';
const ADMIN_USERS_COLLECTION = 'adminUsers';
const ADMIN_AUDIT_COLLECTION = 'adminAuditLogs';
const ADMIN_SERVICES_COLLECTION = 'adminServices';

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

  async function insertTournament(doc, { uid, ownerMeta } = {}) {
    if (!isConnected()) throw new Error('Firestore no disponible');
    if (!uid || typeof uid !== 'string') throw new Error('uid requerido');
    const now = new Date().toISOString();
    const payload = {
      ...doc,
      createdAt: now,
    };
    delete payload._id;
    delete payload.id;
    delete payload.uid;
    payload.uid = String(uid);

    const userPatch = { updatedAt: now };
    if (ownerMeta?.email) userPatch.email = normalizeEmail(ownerMeta.email).slice(0, 160);
    if (ownerMeta?.displayName) userPatch.displayName = String(ownerMeta.displayName).trim().slice(0, 100);
    await getUserDocRef(uid).set(userPatch, { merge: true });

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

  function getUserMembersRef(uid) {
    return getUserDocRef(uid).collection(MEMBERS_COLLECTION);
  }

  async function listAccountMembers(ownerUid) {
    if (!isConnected()) throw new Error('Firestore no disponible');
    const snap = await getUserMembersRef(ownerUid).get();
    return snap.docs
      .map((doc) => normalizeDoc(doc.id, doc.data()))
      .sort((a, b) => String(a.email || '').localeCompare(String(b.email || '')));
  }

  async function getMemberAccess(ownerUid, email) {
    if (!isConnected()) throw new Error('Firestore no disponible');
    const norm = normalizeEmail(email);
    if (!ownerUid || !isValidEmail(norm)) return null;
    const docId = emailToDocId(norm);
    const snap = await getUserMembersRef(ownerUid).doc(docId).get();
    if (!snap.exists) return null;
    const data = snap.data() || {};
    if (data.status && data.status !== 'active') return null;
    return normalizeDoc(snap.id, data);
  }

  async function getUserAdminStatus(uid) {
    if (!isConnected() || !uid) return 'active';
    const snap = await getUserDocRef(uid).get();
    if (!snap.exists) return 'active';
    const status = String(snap.data()?.adminMeta?.status || 'active');
    return ACCOUNT_STATUSES.includes(status) ? status : 'active';
  }

  async function hasAnySharedWorkspaceMembership(email) {
    const norm = normalizeEmail(email);
    if (!isValidEmail(norm)) return { exists: false };
    try {
      const sharedSnap = await db
        .collectionGroup(MEMBERS_COLLECTION)
        .where('email', '==', norm)
        .limit(1)
        .get();
      return { exists: !sharedSnap.empty };
    } catch {
      // Fallback when collectionGroup single-field index is not yet deployed.
      try {
        const usersSnap = await db.collection(USERS_COLLECTION).limit(201).get();
        if (usersSnap.size > 200) {
          return { exists: false, error: 'membership_scan_incomplete' };
        }
        const docId = emailToDocId(norm);
        const snaps = await Promise.all(
          usersSnap.docs.map((userDoc) => userDoc.ref.collection(MEMBERS_COLLECTION).doc(docId).get())
        );
        return { exists: snaps.some((s) => s.exists) };
      } catch (err) {
        return { exists: false, error: err?.code || err?.message || 'membership_check_failed' };
      }
    }
  }

  async function deleteOrphanAuthUserIfNoAppData(uid, { email } = {}) {
    if (!isConnected() || !uid) return { deleted: false, reason: 'unavailable' };
    if (!auth || typeof auth.deleteUser !== 'function') return { deleted: false, reason: 'auth_unavailable' };
    const targetUid = String(uid).trim();
    if (!targetUid) return { deleted: false, reason: 'invalid_uid' };
    try {
      const [userSnap, playerSnap, tournamentsSnap, membersSnap] = await Promise.all([
        getUserDocRef(targetUid).get(),
        db.collection(PLAYERS_COLLECTION).doc(targetUid).get(),
        getUserTournamentsRef(targetUid).limit(1).get(),
        getUserMembersRef(targetUid).limit(1).get(),
      ]);
      if (userSnap.exists || !tournamentsSnap.empty || !membersSnap.empty || playerSnap.exists) {
        return { deleted: false, reason: 'has_app_data' };
      }
      if (email) {
        const membership = await hasAnySharedWorkspaceMembership(email);
        if (membership.error) {
          return { deleted: false, reason: membership.error };
        }
        if (membership.exists) {
          return { deleted: false, reason: 'has_shared_workspace_access' };
        }
      }
      if (typeof auth.getUser === 'function') {
        const userRecord = await auth.getUser(targetUid);
        const createdMs = Date.parse(userRecord?.metadata?.creationTime || '');
        const lastSignInMs = Date.parse(userRecord?.metadata?.lastSignInTime || '');
        if (
          Number.isFinite(createdMs) &&
          Number.isFinite(lastSignInMs) &&
          Math.abs(lastSignInMs - createdMs) > 60_000
        ) {
          return { deleted: false, reason: 'existing_auth_account' };
        }
      }
      await auth.deleteUser(targetUid);
      return { deleted: true };
    } catch (error) {
      return { deleted: false, reason: error?.code || error?.message || 'delete_failed' };
    }
  }

  async function addAccountMember(ownerUid, { email, role = 'viewer', displayName = '', invitedBy = '', ownerMeta } = {}) {
    if (!isConnected()) throw new Error('Firestore no disponible');
    const norm = normalizeEmail(email);
    if (!isValidEmail(norm)) throw new Error('Email de Google inválido');
    const requestedRole = role === undefined || role === null || role === '' ? 'viewer' : String(role);
    if (!WORKSPACE_ROLES.includes(requestedRole)) throw new Error('Rol inválido');
    const docId = emailToDocId(norm);
    const now = new Date().toISOString();

    const ownerPatch = { updatedAt: now };
    if (ownerMeta?.email) ownerPatch.email = normalizeEmail(ownerMeta.email).slice(0, 160);
    if (ownerMeta?.displayName) ownerPatch.displayName = String(ownerMeta.displayName).trim().slice(0, 100);
    await getUserDocRef(ownerUid).set(ownerPatch, { merge: true });

    const record = {
      ownerUid: String(ownerUid),
      email: norm,
      displayName: String(displayName || '').trim().slice(0, 100),
      role: requestedRole,
      status: 'active',
      invitedBy: String(invitedBy || '').trim().slice(0, 160),
      createdAt: now,
      updatedAt: now,
    };
    await getUserMembersRef(ownerUid).doc(docId).set(record, { merge: true });
    return normalizeDoc(docId, record);
  }

  async function updateAccountMemberRole(ownerUid, memberId, role) {
    if (!isConnected()) throw new Error('Firestore no disponible');
    if (!WORKSPACE_ROLES.includes(String(role))) throw new Error('Rol inválido');
    const ref = getUserMembersRef(ownerUid).doc(String(memberId));
    const snap = await ref.get();
    if (!snap.exists) return null;
    const patch = { role: String(role), updatedAt: new Date().toISOString() };
    await ref.set(patch, { merge: true });
    return normalizeDoc(snap.id, { ...snap.data(), ...patch });
  }

  async function removeAccountMember(ownerUid, memberId) {
    if (!isConnected()) throw new Error('Firestore no disponible');
    const ref = getUserMembersRef(ownerUid).doc(String(memberId));
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  }

  async function listWorkspacesForEmail(email) {
    if (!isConnected()) throw new Error('Firestore no disponible');
    const norm = normalizeEmail(email);
    if (!isValidEmail(norm)) return [];

    const matches = [];
    try {
      const snap = await db
        .collectionGroup(MEMBERS_COLLECTION)
        .where('email', '==', norm)
        .get();
      for (const doc of snap.docs) {
        const data = doc.data() || {};
        if (data.status && data.status !== 'active') continue;
        const ownerUid = data.ownerUid || doc.ref.parent.parent?.id || '';
        if (!ownerUid) continue;
        matches.push({ ownerUid, role: data.role || 'viewer', memberId: doc.id });
      }
    } catch {
      // Fallback when collectionGroup single-field index is not yet deployed.
      const usersSnap = await db.collection(USERS_COLLECTION).get();
      const docId = emailToDocId(norm);
      for (const userDoc of usersSnap.docs) {
        const mSnap = await userDoc.ref.collection(MEMBERS_COLLECTION).doc(docId).get();
        if (!mSnap.exists) continue;
        const data = mSnap.data() || {};
        if (data.status && data.status !== 'active') continue;
        matches.push({ ownerUid: userDoc.id, role: data.role || 'viewer', memberId: mSnap.id });
      }
    }

    const results = [];
    for (const m of matches) {
      const ownerSnap = await getUserDocRef(m.ownerUid).get();
      const ownerData = ownerSnap.exists ? ownerSnap.data() || {} : {};
      results.push({
        ownerUid: m.ownerUid,
        ownerEmail: ownerData.email || '',
        ownerName: ownerData.displayName || ownerData.email || 'Cuenta compartida',
        role: m.role,
        memberId: m.memberId,
      });
    }
    return results;
  }

  async function listAdminUsers() {
    if (!isConnected()) throw new Error('Firestore no disponible');
    const snap = await db.collection(ADMIN_USERS_COLLECTION).get();
    return snap.docs
      .map((doc) => normalizeDoc(doc.id, doc.data()))
      .sort((a, b) => String(a.email || '').localeCompare(String(b.email || '')));
  }

  async function getAdminUserByEmail(email) {
    if (!isConnected()) throw new Error('Firestore no disponible');
    const norm = normalizeEmail(email);
    if (!isValidEmail(norm)) return null;
    const snap = await db.collection(ADMIN_USERS_COLLECTION).doc(emailToDocId(norm)).get();
    if (!snap.exists) return null;
    const data = snap.data() || {};
    if (data.active === false) return null;
    return normalizeDoc(snap.id, data);
  }

  async function upsertAdminUser({ email, role = 'viewer', displayName = '', addedBy = '' } = {}) {
    if (!isConnected()) throw new Error('Firestore no disponible');
    const norm = normalizeEmail(email);
    if (!isValidEmail(norm)) throw new Error('Email de Google inválido');
    const requestedRole = role === undefined || role === null || role === '' ? 'viewer' : String(role);
    if (!ADMIN_ROLES.includes(requestedRole)) throw new Error('Rol de administrador inválido');
    const docId = emailToDocId(norm);
    const ref = db.collection(ADMIN_USERS_COLLECTION).doc(docId);
    const existing = await ref.get();
    const now = new Date().toISOString();
    const record = {
      email: norm,
      role: requestedRole,
      displayName: String(displayName || '').trim().slice(0, 100),
      active: true,
      addedBy: existing.exists ? existing.data()?.addedBy || addedBy : String(addedBy || '').slice(0, 160),
      createdAt: existing.exists ? existing.data()?.createdAt || now : now,
      updatedAt: now,
    };
    await ref.set(record, { merge: true });
    return normalizeDoc(docId, record);
  }

  async function removeAdminUser(idOrEmail) {
    if (!isConnected()) throw new Error('Firestore no disponible');
    const raw = String(idOrEmail || '').trim();
    if (!raw) return false;
    const docId = raw.includes('@') ? emailToDocId(raw) : raw;
    const ref = db.collection(ADMIN_USERS_COLLECTION).doc(docId);
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  }

  async function appendAdminAuditLog(entry = {}) {
    if (!isConnected()) return null;
    try {
      const payload = {
        action: String(entry.action || 'unknown').slice(0, 64),
        actorEmail: String(entry.actorEmail || '').slice(0, 160),
        actorRole: String(entry.actorRole || '').slice(0, 32),
        target: String(entry.target || '').slice(0, 160),
        details: entry.details && typeof entry.details === 'object' ? entry.details : {},
        createdAt: new Date().toISOString(),
      };
      const ref = await db.collection(ADMIN_AUDIT_COLLECTION).add(payload);
      return normalizeDoc(ref.id, payload);
    } catch {
      return null;
    }
  }

  async function listAdminAuditLogs({ limit = 100 } = {}) {
    if (!isConnected()) throw new Error('Firestore no disponible');
    const safeLimit = Math.min(300, Math.max(1, Math.trunc(Number(limit) || 100)));
    const snap = await db
      .collection(ADMIN_AUDIT_COLLECTION)
      .orderBy('createdAt', 'desc')
      .limit(safeLimit)
      .get();
    return snap.docs.map((doc) => normalizeDoc(doc.id, doc.data()));
  }

  async function listAdminServices() {
    if (!isConnected()) throw new Error('Firestore no disponible');
    const snap = await db.collection(ADMIN_SERVICES_COLLECTION).get();
    return snap.docs
      .map((doc) => ({ ...normalizeDoc(doc.id, doc.data()), custom: true }))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }

  async function upsertAdminService(service = {}) {
    if (!isConnected()) throw new Error('Firestore no disponible');
    const name = String(service.name || '').trim().slice(0, 80);
    if (!name) throw new Error('Nombre de servicio requerido');
    const now = new Date().toISOString();

    let monthlyCostUsd = null;
    if (service.monthlyCostUsd !== null && service.monthlyCostUsd !== '' && service.monthlyCostUsd !== undefined) {
      const parsed = Number(service.monthlyCostUsd);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new Error('Coste mensual inválido (debe ser un número mayor o igual a 0)');
      }
      monthlyCostUsd = parsed;
    }

    const rawUrl = String(service.consoleUrl || '').trim();
    const safeUrl = rawUrl ? sanitizeExternalUrl(rawUrl) : '';
    if (rawUrl && !safeUrl) {
      throw new Error('La URL de consola debe ser una URL HTTPS válida');
    }

    const rawCurrency =
      service.currency === undefined || service.currency === null || String(service.currency).trim() === ''
        ? 'USD'
        : String(service.currency).trim().slice(0, 8).toUpperCase();
    if (!['EUR', 'USD'].includes(rawCurrency)) {
      throw new Error('Divisa inválida. Valores permitidos: EUR, USD');
    }

    const payload = {
      name,
      category: String(service.category || 'external-api').trim().slice(0, 40),
      monthlyCostUsd,
      currency: rawCurrency,
      monthlyUsageLabel: String(service.monthlyUsageLabel || '').trim().slice(0, 120),
      consoleUrl: safeUrl,
      notes: String(service.notes || '').trim().slice(0, 240),
      source: monthlyCostUsd !== null ? 'configured' : 'link-only',
      updatedAt: now,
      updatedBy: String(service.updatedBy || '').slice(0, 160),
    };
    const id = service.id ? String(service.id).replace(/[^a-zA-Z0-9_-]/g, '') : '';
    if (id) {
      await db.collection(ADMIN_SERVICES_COLLECTION).doc(id).set(payload, { merge: true });
      return { id, ...payload, custom: true };
    }
    payload.createdAt = now;
    const ref = await db.collection(ADMIN_SERVICES_COLLECTION).add(payload);
    return { id: ref.id, ...payload, custom: true };
  }

  async function removeAdminService(id) {
    if (!isConnected()) throw new Error('Firestore no disponible');
    if (!id) return false;
    const ref = db.collection(ADMIN_SERVICES_COLLECTION).doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  }

  async function listAllUsersDataForAdmin({ maxUsers = 500, maxTournamentsPerUser = 500 } = {}) {
    if (!isConnected()) throw new Error('Firestore no disponible');
    const usersSnap = await db.collection(USERS_COLLECTION).limit(maxUsers).get();
    const users = [];
    const tournamentsByUser = new Map();
    const membersByUser = new Map();

    // Include Firebase Auth accounts that may not yet have a Firestore users/{uid} doc.
    const byUid = new Map();
    for (const doc of usersSnap.docs) {
      const data = doc.data() || {};
      const entry = {
        uid: doc.id,
        displayName: data.displayName || '',
        email: data.email || '',
        updatedAt: data.updatedAt || null,
        adminMeta: data.adminMeta || { planTier: null, status: 'active', adminNote: '' },
      };
      byUid.set(doc.id, entry);
    }

    if (auth && typeof auth.listUsers === 'function') {
      try {
        const listed = await auth.listUsers(maxUsers);
        for (const u of listed.users || []) {
          if (byUid.has(u.uid)) {
            const existing = byUid.get(u.uid);
            if (!existing.email && u.email) existing.email = u.email;
            if (!existing.displayName && u.displayName) existing.displayName = u.displayName;
            existing.disabled = Boolean(u.disabled);
            existing.lastSignInTime = u.metadata?.lastSignInTime || null;
            existing.creationTime = u.metadata?.creationTime || null;
          } else {
            byUid.set(u.uid, {
              uid: u.uid,
              displayName: u.displayName || '',
              email: u.email || '',
              disabled: Boolean(u.disabled),
              lastSignInTime: u.metadata?.lastSignInTime || null,
              creationTime: u.metadata?.creationTime || null,
              updatedAt: u.metadata?.lastSignInTime || null,
              adminMeta: { planTier: null, status: u.disabled ? 'suspended' : 'active', adminNote: '' },
            });
          }
        }
      } catch {
        // Ignore if service account lacks Firebase Auth Viewer scope.
      }
    }

    const entries = Array.from(byUid.values());
    const BATCH_SIZE = 10;
    for (let i = 0; i < entries.length; i += BATCH_SIZE) {
      const batch = entries.slice(i, i + BATCH_SIZE);
      await Promise.all(
        batch.map(async (user) => {
          users.push(user);
          const [tSnap, mSnap] = await Promise.all([
            getUserTournamentsRef(user.uid).limit(maxTournamentsPerUser).get(),
            getUserMembersRef(user.uid).get(),
          ]);
          tournamentsByUser.set(
            user.uid,
            tSnap.docs.map((d) => normalizeDoc(d.id, d.data()))
          );
          membersByUser.set(
            user.uid,
            mSnap.docs.map((d) => normalizeDoc(d.id, d.data()))
          );
        })
      );
    }

    return { users, tournamentsByUser, membersByUser };
  }

  async function updateUserAdminMeta(uid, patch = {}, updatedBy = '') {
    if (!isConnected()) throw new Error('Firestore no disponible');
    const targetUid = String(uid || '').trim();
    if (!targetUid) throw new Error('uid requerido');
    const ref = getUserDocRef(targetUid);
    const snap = await ref.get();
    const prev = snap.exists ? snap.data()?.adminMeta || {} : {};
    const nextMeta = {
      ...prev,
      updatedAt: new Date().toISOString(),
      updatedBy: String(updatedBy || '').slice(0, 160),
    };
    if ('planTier' in patch) {
      if (patch.planTier === null || patch.planTier === '') {
        nextMeta.planTier = null;
      } else if (PLAN_TIERS.includes(String(patch.planTier))) {
        nextMeta.planTier = String(patch.planTier);
      } else {
        throw new Error(`Plan inválido. Valores permitidos: ${PLAN_TIERS.join(', ')}`);
      }
    }
    if ('status' in patch) {
      if (ACCOUNT_STATUSES.includes(String(patch.status))) {
        nextMeta.status = String(patch.status);
      } else {
        throw new Error(`Estado inválido. Valores permitidos: ${ACCOUNT_STATUSES.join(', ')}`);
      }
    }
    if ('adminNote' in patch) {
      nextMeta.adminNote = String(patch.adminNote || '').trim().slice(0, 500);
    }
    await ref.set({ adminMeta: nextMeta }, { merge: true });
    return nextMeta;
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
    getUserAdminStatus,
    deleteOrphanAuthUserIfNoAppData,
    upsertUserProfile,
    listTournaments,
    insertTournament,
    deleteTournament,
    aggregateMongoSummary,
    listAccountMembers,
    getMemberAccess,
    addAccountMember,
    updateAccountMemberRole,
    removeAccountMember,
    listWorkspacesForEmail,
    listAdminUsers,
    getAdminUserByEmail,
    upsertAdminUser,
    removeAdminUser,
    appendAdminAuditLog,
    listAdminAuditLogs,
    listAdminServices,
    upsertAdminService,
    removeAdminService,
    listAllUsersDataForAdmin,
    updateUserAdminMeta,
    closeMongo,
  };
}
