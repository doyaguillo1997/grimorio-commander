import { ACCOUNT_STATUSES, isValidEmail, normalizeEmail } from '../../lib/admin-metrics.mjs';
import {
  INVITATIONS_COLLECTION,
  MEMBERSHIPS_COLLECTION,
  ORGANIZATIONS_COLLECTION,
  PLAYERS_COLLECTION,
  TOURNAMENTS_COLLECTION,
  USERS_COLLECTION,
  defaultOrgIdForUser,
} from './collections.mjs';

export function createUsersRepo({ getDb, getAuth }) {
  function getUserDocRef(uid) {
    if (!uid) throw new Error('Usuario no autenticado');
    return getDb().collection(USERS_COLLECTION).doc(String(uid));
  }

  async function getUserProfile(uid) {
    const snap = await getUserDocRef(uid).get();
    if (!snap.exists) {
      return {
        uid: String(uid),
        storeId: null,
        storeRole: null,
        preferences: { theme: 'codex-dark' },
      };
    }
    const data = snap.data() || {};
    return {
      uid: String(uid),
      displayName: data.displayName || '',
      email: data.email || '',
      storeId: data.storeId || null,
      storeRole: data.storeRole || null,
      preferences: {
        theme: 'codex-dark',
        ...(data.preferences || {}),
      },
      updatedAt: data.updatedAt || null,
    };
  }

  async function setUserStoreLink(uid, { storeId = null, storeRole = null } = {}) {
    if (!uid) throw new Error('uid requerido');
    const cleanStoreId = storeId ? String(storeId).trim().slice(0, 128) : null;
    const cleanRole = cleanStoreId && (storeRole === 'owner' || storeRole === 'event_manager')
      ? storeRole
      : cleanStoreId
        ? 'owner'
        : null;
    const payload = {
      schemaVersion: 1,
      storeId: cleanStoreId,
      storeRole: cleanRole,
      updatedAt: new Date().toISOString(),
    };
    await getUserDocRef(uid).set(payload, { merge: true });
    return payload;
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
      schemaVersion: 1,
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

  async function getUserAdminStatus(uid) {
    const db = getDb();
    if (!db || !uid) return 'active';
    const snap = await getUserDocRef(uid).get();
    if (!snap.exists) return 'active';
    const status = String(snap.data()?.adminMeta?.status || 'active');
    return ACCOUNT_STATUSES.includes(status) ? status : 'active';
  }

  async function deleteOrphanAuthUserIfNoAppData(uid, { email } = {}) {
    const db = getDb();
    const auth = getAuth();
    if (!db || !uid) return { deleted: false, reason: 'unavailable' };
    if (!auth || typeof auth.deleteUser !== 'function') {
      return { deleted: false, reason: 'auth_unavailable' };
    }
    const targetUid = String(uid).trim();
    if (!targetUid) return { deleted: false, reason: 'invalid_uid' };
    try {
      const defaultOrgId = defaultOrgIdForUser(targetUid);
      const norm = normalizeEmail(email);
      const checks = [
        getUserDocRef(targetUid).get(),
        db.collection(PLAYERS_COLLECTION).doc(targetUid).get(),
        db.collection(ORGANIZATIONS_COLLECTION).doc(defaultOrgId).get(),
        db.collection(TOURNAMENTS_COLLECTION).where('createdByUid', '==', targetUid).limit(1).get(),
        db.collection(MEMBERSHIPS_COLLECTION).where('uid', '==', targetUid).limit(1).get(),
      ];
      if (isValidEmail(norm)) {
        checks.push(db.collection(INVITATIONS_COLLECTION).where('email', '==', norm).limit(1).get());
      }
      const [userSnap, playerSnap, orgSnap, tournamentsSnap, membershipsSnap, invitationsSnap] =
        await Promise.all(checks);

      if (userSnap.exists || playerSnap.exists || orgSnap.exists || !tournamentsSnap.empty) {
        return { deleted: false, reason: 'has_app_data' };
      }
      if (!membershipsSnap.empty || (invitationsSnap && !invitationsSnap.empty)) {
        return { deleted: false, reason: 'has_shared_workspace_access' };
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

  return {
    getUserDocRef,
    getUserProfile,
    upsertUserProfile,
    setUserStoreLink,
    getUserAdminStatus,
    deleteOrphanAuthUserIfNoAppData,
  };
}
