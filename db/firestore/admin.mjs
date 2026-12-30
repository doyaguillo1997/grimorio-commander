import {
  ACCOUNT_STATUSES,
  ADMIN_ROLES,
  PLAN_TIERS,
  emailToDocId,
  isValidEmail,
  normalizeEmail,
  sanitizeExternalUrl,
} from '../../lib/admin-metrics.mjs';
import {
  ADMIN_AUDIT_COLLECTION,
  ADMIN_SERVICES_COLLECTION,
  ADMIN_USERS_COLLECTION,
  ORGANIZATIONS_COLLECTION,
  STATS_SUBCOLLECTION,
  TOURNAMENTS_COLLECTION,
  USERS_COLLECTION,
  defaultOrgIdForUser,
  normalizeDoc,
} from './collections.mjs';
import { mergeTournamentForStaff } from '../../lib/tournament-privacy.mjs';

export function createAdminRepo({
  getDb,
  getAuth,
  assertConnected,
  getUserDocRef,
  listOrganizationMembers,
  fetchFinancialDocsByIds,
}) {
  async function listAdminUsers() {
    assertConnected();
    const snap = await getDb().collection(ADMIN_USERS_COLLECTION).get();
    return snap.docs
      .map((doc) => normalizeDoc(doc.id, doc.data()))
      .sort((a, b) => String(a.email || '').localeCompare(String(b.email || '')));
  }

  async function getAdminUserByEmail(email) {
    assertConnected();
    const norm = normalizeEmail(email);
    if (!isValidEmail(norm)) return null;
    const snap = await getDb().collection(ADMIN_USERS_COLLECTION).doc(emailToDocId(norm)).get();
    if (!snap.exists) return null;
    const data = snap.data() || {};
    if (data.active === false) return null;
    return normalizeDoc(snap.id, data);
  }

  async function upsertAdminUser({ email, role = 'viewer', displayName = '', addedBy = '' } = {}) {
    assertConnected();
    const norm = normalizeEmail(email);
    if (!isValidEmail(norm)) throw new Error('Email de Google inválido');
    const requestedRole = role === undefined || role === null || role === '' ? 'viewer' : String(role);
    if (!ADMIN_ROLES.includes(requestedRole)) throw new Error('Rol de administrador inválido');
    const docId = emailToDocId(norm);
    const ref = getDb().collection(ADMIN_USERS_COLLECTION).doc(docId);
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
    assertConnected();
    const raw = String(idOrEmail || '').trim();
    if (!raw) return false;
    const docId = raw.includes('@') ? emailToDocId(raw) : raw;
    const ref = getDb().collection(ADMIN_USERS_COLLECTION).doc(docId);
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  }

  async function appendAdminAuditLog(entry = {}) {
    const db = getDb();
    if (!db) return null;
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
    assertConnected();
    const safeLimit = Math.min(300, Math.max(1, Math.trunc(Number(limit) || 100)));
    const snap = await getDb()
      .collection(ADMIN_AUDIT_COLLECTION)
      .orderBy('createdAt', 'desc')
      .limit(safeLimit)
      .get();
    return snap.docs.map((doc) => normalizeDoc(doc.id, doc.data()));
  }

  async function listAdminServices() {
    assertConnected();
    const snap = await getDb().collection(ADMIN_SERVICES_COLLECTION).get();
    return snap.docs
      .map((doc) => ({ ...normalizeDoc(doc.id, doc.data()), custom: true }))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }

  async function upsertAdminService(service = {}) {
    assertConnected();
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
      await getDb().collection(ADMIN_SERVICES_COLLECTION).doc(id).set(payload, { merge: true });
      return { id, ...payload, custom: true };
    }
    payload.createdAt = now;
    const ref = await getDb().collection(ADMIN_SERVICES_COLLECTION).add(payload);
    return { id: ref.id, ...payload, custom: true };
  }

  async function removeAdminService(id) {
    assertConnected();
    if (!id) return false;
    const ref = getDb().collection(ADMIN_SERVICES_COLLECTION).doc(String(id));
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  }

  async function listAllUsersDataForAdmin({
    maxUsers = 500,
    maxTournamentsPerUser = 200,
  } = {}) {
    assertConnected();
    const db = getDb();
    const auth = getAuth();
    const [usersSnap, orgsSnap] = await Promise.all([
      db.collection(USERS_COLLECTION).limit(maxUsers).get(),
      db.collection(ORGANIZATIONS_COLLECTION).limit(maxUsers).get(),
    ]);

    const byUid = new Map();
    for (const doc of usersSnap.docs) {
      const data = doc.data() || {};
      byUid.set(doc.id, {
        uid: doc.id,
        displayName: data.displayName || '',
        email: data.email || '',
        updatedAt: data.updatedAt || null,
        adminMeta: data.adminMeta || { planTier: null, status: 'active', adminNote: '' },
      });
    }

    // Merge owner org billing.planTier as source of truth for plan tier
    for (const doc of orgsSnap.docs) {
      const data = doc.data() || {};
      const ownerUid = String(data.ownerUid || '').trim();
      if (!ownerUid) continue;
      const existing = byUid.get(ownerUid) || {
        uid: ownerUid,
        displayName: data.ownerName || data.name || '',
        email: data.ownerEmail || '',
        updatedAt: data.updatedAt || null,
        adminMeta: { planTier: null, status: 'active', adminNote: '' },
      };
      if (!existing.email && data.ownerEmail) existing.email = data.ownerEmail;
      if (!existing.displayName && (data.ownerName || data.name)) {
        existing.displayName = data.ownerName || data.name;
      }
      if (data.billing && 'planTier' in data.billing) {
        existing.adminMeta = {
          ...existing.adminMeta,
          planTier: data.billing.planTier ?? null,
        };
      }
      byUid.set(ownerUid, existing);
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

    const users = [];
    const tournamentsByUser = new Map();
    const membersByUser = new Map();
    const statsByUser = new Map();

    const entries = Array.from(byUid.values());
    const BATCH_SIZE = 10;
    for (let i = 0; i < entries.length; i += BATCH_SIZE) {
      const batch = entries.slice(i, i + BATCH_SIZE);
      await Promise.all(
        batch.map(async (user) => {
          users.push(user);
          const orgId = defaultOrgIdForUser(user.uid);
          const [tSnap, members, statSnap] = await Promise.all([
            db
              .collection(TOURNAMENTS_COLLECTION)
              .where('organizationId', '==', orgId)
              .orderBy('playedAt', 'desc')
              .limit(maxTournamentsPerUser)
              .get(),
            listOrganizationMembers(orgId),
            db
              .collection(ORGANIZATIONS_COLLECTION)
              .doc(orgId)
              .collection(STATS_SUBCOLLECTION)
              .doc('all')
              .get(),
          ]);

          const eventDocs = tSnap.docs.map((d) => normalizeDoc(d.id, d.data()));
          const finMap = await fetchFinancialDocsByIds(
            orgId,
            eventDocs.map((d) => d.id)
          );
          tournamentsByUser.set(
            user.uid,
            eventDocs.map((ev) => mergeTournamentForStaff(ev, finMap.get(ev.id) || null))
          );
          membersByUser.set(user.uid, members);
          if (statSnap.exists) statsByUser.set(user.uid, statSnap.data() || null);
        })
      );
    }

    return { users, tournamentsByUser, membersByUser, statsByUser };
  }

  async function updateUserAdminMeta(uid, patch = {}, updatedBy = '') {
    assertConnected();
    const targetUid = String(uid || '').trim();
    if (!targetUid) throw new Error('uid requerido');
    const now = new Date().toISOString();
    const actor = String(updatedBy || '').slice(0, 160);

    const ref = getUserDocRef(targetUid);
    const snap = await ref.get();
    const prev = snap.exists ? snap.data()?.adminMeta || {} : {};
    const nextMeta = {
      ...prev,
      updatedAt: now,
      updatedBy: actor,
    };

    let planUpdated = false;
    if ('planTier' in patch) {
      if (patch.planTier === null || patch.planTier === '') {
        nextMeta.planTier = null;
      } else if (PLAN_TIERS.includes(String(patch.planTier))) {
        nextMeta.planTier = String(patch.planTier);
      } else {
        throw new Error(`Plan inválido. Valores permitidos: ${PLAN_TIERS.join(', ')}`);
      }
      planUpdated = true;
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

    const writes = [ref.set({ adminMeta: nextMeta }, { merge: true })];
    if (planUpdated) {
      const orgRef = getDb().collection(ORGANIZATIONS_COLLECTION).doc(defaultOrgIdForUser(targetUid));
      writes.push(
        orgRef.set(
          {
            ownerUid: targetUid,
            billing: { planTier: nextMeta.planTier, updatedAt: now, updatedBy: actor },
            updatedAt: now,
          },
          { merge: true }
        )
      );
    }
    await Promise.all(writes);
    return nextMeta;
  }

  return {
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
  };
}
