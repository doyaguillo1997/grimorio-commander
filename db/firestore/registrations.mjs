import crypto from 'node:crypto';
import { isValidEmail, normalizeEmail } from '../../lib/admin-metrics.mjs';
import {
  formatJoinCode,
  generateRandomJoinCode,
  isValidJoinCode,
  normalizeJoinCode,
} from '../../lib/join-codes.mjs';
import {
  normalizeTournamentRules,
  normalizeTournamentStatus,
  sanitizePublicOrganizerName,
  toPublicOrganizationView,
  toPublicTournamentView,
} from '../../lib/tournament-privacy.mjs';
import {
  ORGANIZATIONS_COLLECTION,
  PLAYERS_COLLECTION,
  REGISTRATIONS_COLLECTION,
  STORE_PLAYERS_COLLECTION,
  TOURNAMENTS_COLLECTION,
  TOURNAMENT_JOIN_CODES_COLLECTION,
  normalizeDoc,
  registrationDocId,
  storePlayerDocId,
} from './collections.mjs';

export const REGISTRATION_STATUSES = Object.freeze(['registered', 'checked_in', 'dropped']);
export const JOIN_SOURCES = Object.freeze([
  'qr',
  'code',
  'store_directory',
  'store_auto',
  'store_staff',
]);

function makeEmptyLiveStats() {
  return {
    matchPoints: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    gamesWon: 0,
    gamesLost: 0,
    hadBye: false,
    opponents: [],
  };
}

function makeHttpError(statusCode, message, code = '') {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

function sanitizePlayerName(raw, fallback = 'Jugador') {
  const trimmed = String(raw || '').trim().slice(0, 80);
  if (!trimmed) return fallback;
  return trimmed;
}

export async function reserveUniqueJoinCodeInTx(tx, db, { tournamentId, organizationId, now }) {
  const readDoc = (ref) => (tx ? tx.get(ref) : ref.get());
  const writeDoc = (ref, data, opts) => (tx ? tx.set(ref, data, opts) : ref.set(data, opts));

  for (let attempt = 0; attempt < 12; attempt += 1) {
    const code = generateRandomJoinCode();
    const ref = db.collection(TOURNAMENT_JOIN_CODES_COLLECTION).doc(code);
    const snap = await readDoc(ref);
    if (!snap.exists) {
      await writeDoc(ref, {
        schemaVersion: 1,
        code,
        tournamentId: String(tournamentId),
        organizationId: String(organizationId),
        createdAt: now,
        updatedAt: now,
      });
      return code;
    }
  }
  throw makeHttpError(503, 'No se pudo generar un código único de torneo. Inténtalo de nuevo.');
}

export function createRegistrationsRepo({ getDb, assertConnected, getOrganization }) {
  function getTournamentRef(id) {
    return getDb().collection(TOURNAMENTS_COLLECTION).doc(String(id));
  }

  function getJoinCodeRef(code) {
    return getDb().collection(TOURNAMENT_JOIN_CODES_COLLECTION).doc(String(code));
  }

  function getRegistrationRef(tournamentId, participantId) {
    return getDb()
      .collection(REGISTRATIONS_COLLECTION)
      .doc(registrationDocId(tournamentId, participantId));
  }

  function getStorePlayerRef(organizationId, playerUid) {
    return getDb()
      .collection(STORE_PLAYERS_COLLECTION)
      .doc(storePlayerDocId(organizationId, playerUid));
  }

  function getPlayerRef(uid) {
    return getDb().collection(PLAYERS_COLLECTION).doc(String(uid));
  }

  async function runTx(fn) {
    const db = getDb();
    if (typeof db.runTransaction === 'function') {
      return db.runTransaction((tx) => fn(tx));
    }
    return fn(null);
  }

  async function ensureTournamentJoinCode(tournamentId, { organizationId } = {}) {
    assertConnected();
    const orgId = String(organizationId || '').trim();
    if (!tournamentId || !orgId) return null;

    const db = getDb();
    const tRef = getTournamentRef(tournamentId);

    return runTx(async (tx) => {
      const readDoc = (ref) => (tx ? tx.get(ref) : ref.get());
      const writeDoc = (ref, data, opts) => (tx ? tx.set(ref, data, opts) : ref.set(data, opts));

      const tSnap = await readDoc(tRef);
      if (!tSnap.exists) return null;
      const ev = normalizeDoc(tSnap.id, tSnap.data());
      if (String(ev.organizationId || '') !== orgId) return null;
      if (normalizeTournamentStatus(ev.status, 'draft') === 'closed') {
        throw makeHttpError(400, 'Un torneo finalizado no dispone de código de acceso.');
      }

      const existingCode = normalizeJoinCode(ev.joinCode || '');
      if (existingCode) {
        const codeRef = getJoinCodeRef(existingCode);
        const codeSnap = await readDoc(codeRef);
        const now = new Date().toISOString();
        if (!codeSnap.exists) {
          await writeDoc(codeRef, {
            schemaVersion: 1,
            code: existingCode,
            tournamentId: ev.id,
            organizationId: orgId,
            createdAt: now,
            updatedAt: now,
          });
        }
        return {
          tournament: ev,
          joinCode: existingCode,
          joinCodeFormatted: formatJoinCode(existingCode),
        };
      }

      const now = new Date().toISOString();
      const newCode = await reserveUniqueJoinCodeInTx(tx, db, {
        tournamentId: ev.id,
        organizationId: orgId,
        now,
      });
      await writeDoc(tRef, { joinCode: newCode, updatedAt: now }, { merge: true });
      return {
        tournament: { ...ev, joinCode: newCode, updatedAt: now },
        joinCode: newCode,
        joinCodeFormatted: formatJoinCode(newCode),
      };
    });
  }

  async function regenerateTournamentJoinCode(tournamentId, { organizationId } = {}) {
    assertConnected();
    const orgId = String(organizationId || '').trim();
    if (!tournamentId || !orgId) return null;

    const db = getDb();
    const tRef = getTournamentRef(tournamentId);

    return runTx(async (tx) => {
      const readDoc = (ref) => (tx ? tx.get(ref) : ref.get());
      const writeDoc = (ref, data, opts) => (tx ? tx.set(ref, data, opts) : ref.set(data, opts));
      const deleteDoc = (ref) => (tx ? tx.delete(ref) : ref.delete());

      const tSnap = await readDoc(tRef);
      if (!tSnap.exists) return null;
      const ev = normalizeDoc(tSnap.id, tSnap.data());
      if (String(ev.organizationId || '') !== orgId) return null;
      if (normalizeTournamentStatus(ev.status, 'draft') === 'closed') {
        throw makeHttpError(400, 'No se puede regenerar el código de un torneo cerrado');
      }

      const prevCode = normalizeJoinCode(ev.joinCode || '');
      const prevRef = prevCode ? getJoinCodeRef(prevCode) : null;
      const prevSnap = prevRef ? await readDoc(prevRef) : null;
      const now = new Date().toISOString();
      const newCode = await reserveUniqueJoinCodeInTx(tx, db, {
        tournamentId: ev.id,
        organizationId: orgId,
        now,
      });

      if (
        prevRef &&
        prevCode !== newCode &&
        prevSnap?.exists &&
        String(prevSnap.data()?.tournamentId || '') === ev.id
      ) {
        await deleteDoc(prevRef);
      }

      await writeDoc(tRef, { joinCode: newCode, updatedAt: now }, { merge: true });
      return {
        tournament: { ...ev, joinCode: newCode, updatedAt: now },
        joinCode: newCode,
        joinCodeFormatted: formatJoinCode(newCode),
        previousCode: prevCode || null,
      };
    });
  }

  async function resolveTournamentByJoinCode(rawCode) {
    assertConnected();
    const code = normalizeJoinCode(rawCode);
    if (!isValidJoinCode(code)) return null;

    const codeSnap = await getJoinCodeRef(code).get();
    if (!codeSnap.exists) return null;
    const codeData = codeSnap.data() || {};
    const tournamentId = String(codeData.tournamentId || '').trim();
    if (!tournamentId) return null;

    const tSnap = await getTournamentRef(tournamentId).get();
    if (!tSnap.exists) return null;
    const eventDoc = normalizeDoc(tSnap.id, tSnap.data());
    if (normalizeJoinCode(eventDoc.joinCode || '') !== code) return null;

    return {
      code,
      codeFormatted: formatJoinCode(code),
      tournamentId: eventDoc.id,
      eventDoc,
    };
  }

  async function claimGuestRegistrationsForEmail({ uid, email, displayName }) {
    const db = getDb();
    const normEmail = normalizeEmail(email);
    if (!uid || !isValidEmail(normEmail)) return 0;

    const regCol = db.collection(REGISTRATIONS_COLLECTION);
    if (typeof regCol.where !== 'function') return 0;
    const snap = await regCol.where('guestEmail', '==', normEmail).get();
    if (!snap || snap.empty) return 0;

    const now = new Date().toISOString();
    let claimed = 0;

    for (const doc of snap.docs) {
      const data = doc.data() || {};
      if (!data.isGuest) continue;
      const tid = String(data.tournamentId || '').trim();
      const orgId = String(data.organizationId || '').trim();
      if (!tid) continue;

      const targetRef = getRegistrationRef(tid, uid);
      const existingTarget = await targetRef.get();
      if (!existingTarget.exists) {
        const nextReg = {
          ...data,
          participantId: String(uid),
          playerUid: String(uid),
          isGuest: false,
          email: normEmail,
          guestEmail: '',
          displayName: sanitizePlayerName(displayName || data.displayName, 'Jugador'),
          updatedAt: now,
        };
        await targetRef.set(nextReg, { merge: true });
      }
      await doc.ref.delete();

      if (orgId) {
        const org = typeof getOrganization === 'function' ? await getOrganization(orgId) : null;
        await getStorePlayerRef(orgId, uid).set(
          {
            schemaVersion: 1,
            organizationId: orgId,
            organizationSlug: org?.slug || '',
            organizationName: sanitizePublicOrganizerName(org?.name, 'Organizador'),
            playerUid: String(uid),
            displayName: sanitizePlayerName(displayName || data.displayName, 'Jugador'),
            email: normEmail,
            source: 'store_staff',
            autoJoinEnabled: true,
            updatedAt: now,
            joinedAt: now,
          },
          { merge: true }
        );
      }
      claimed += 1;
    }

    return claimed;
  }

  async function ensurePlayerProfile(uid, { email = '', displayName = '', photoURL = '' } = {}) {
    assertConnected();
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) throw makeHttpError(400, 'uid requerido');

    const ref = getPlayerRef(cleanUid);
    const snap = await ref.get();
    const now = new Date().toISOString();
    const normEmail = normalizeEmail(email);

    let profile;
    if (!snap.exists) {
      const safeName = sanitizePlayerName(displayName || normEmail.split('@')[0], 'Jugador');
      profile = {
        schemaVersion: 1,
        uid: cleanUid,
        displayName: safeName,
        email: normEmail,
        photoURL: typeof photoURL === 'string' ? photoURL.slice(0, 400) : '',
        preferredFormat: '',
        city: '',
        activeTournamentId: null,
        createdAt: now,
        updatedAt: now,
      };
      await ref.set(profile, { merge: true });
    } else {
      const existing = snap.data() || {};
      const patch = {};
      if (normEmail && existing.email !== normEmail) patch.email = normEmail;
      if (photoURL && existing.photoURL !== photoURL) patch.photoURL = String(photoURL).slice(0, 400);
      if (!existing.displayName && displayName) {
        patch.displayName = sanitizePlayerName(displayName, 'Jugador');
      }
      if (Object.keys(patch).length > 0) {
        patch.updatedAt = now;
        await ref.set(patch, { merge: true });
      }
      profile = {
        uid: cleanUid,
        preferredFormat: '',
        city: '',
        ...existing,
        ...patch,
      };
    }

    if (normEmail) {
      await claimGuestRegistrationsForEmail({
        uid: cleanUid,
        email: normEmail,
        displayName: profile.displayName,
      });
    }

    return profile;
  }

  async function getPlayerProfile(uid) {
    assertConnected();
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) return null;
    const snap = await getPlayerRef(cleanUid).get();
    if (!snap.exists) return null;
    return { uid: cleanUid, ...(snap.data() || {}) };
  }

  async function updatePlayerProfile(uid, { displayName, preferredFormat, city } = {}) {
    assertConnected();
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) throw makeHttpError(400, 'uid requerido');
    const cleanName = String(displayName ?? '').trim().slice(0, 80);
    if (!cleanName || /@/.test(cleanName)) {
      throw makeHttpError(400, 'El nombre de jugador no puede estar vacío ni contener un correo');
    }
    const patch = {
      schemaVersion: 1,
      uid: cleanUid,
      displayName: cleanName,
      updatedAt: new Date().toISOString(),
    };
    if (preferredFormat !== undefined) {
      const fmt = String(preferredFormat ?? '').trim().toLowerCase();
      if (fmt && !/^[a-z0-9_-]{1,32}$/.test(fmt)) {
        throw makeHttpError(400, 'Formato favorito inválido');
      }
      patch.preferredFormat = fmt;
    }
    if (city !== undefined) {
      patch.city = String(city ?? '').trim().slice(0, 80);
    }

    const ref = getPlayerRef(cleanUid);
    await ref.set(patch, { merge: true });

    // Best-effort propagation of displayName to active registrations & linked store rosters
    const db = getDb();
    try {
      const regCol = db.collection(REGISTRATIONS_COLLECTION);
      if (typeof regCol.where === 'function') {
        const regSnap = await regCol.where('playerUid', '==', cleanUid).get();
        if (regSnap && !regSnap.empty) {
          await Promise.all(
            regSnap.docs
              .filter((d) => d.data()?.status !== 'dropped')
              .map((d) => d.ref.set({ displayName: cleanName, updatedAt: patch.updatedAt }, { merge: true }))
          );
        }
      }
      const spCol = db.collection(STORE_PLAYERS_COLLECTION);
      if (typeof spCol.where === 'function') {
        const spSnap = await spCol.where('playerUid', '==', cleanUid).get();
        if (spSnap && !spSnap.empty) {
          await Promise.all(
            spSnap.docs.map((d) =>
              d.ref.set({ displayName: cleanName, updatedAt: patch.updatedAt }, { merge: true })
            )
          );
        }
      }
    } catch {
      // Non-fatal: player profile itself is already saved
    }

    const snap = await ref.get();
    return { uid: cleanUid, preferredFormat: '', city: '', ...(snap.data() || {}) };
  }

  async function joinStoreForPlayer({
    organizationId,
    playerUid,
    displayName = '',
    email = '',
    source = 'self_follow',
  } = {}) {
    assertConnected();
    const orgId = String(organizationId || '').trim();
    const uid = String(playerUid || '').trim();
    if (!orgId || !uid) throw makeHttpError(400, 'organizationId y playerUid requeridos');

    const org = typeof getOrganization === 'function' ? await getOrganization(orgId) : null;
    if (!org) throw makeHttpError(404, 'Organizador no encontrado');

    const ref = getStorePlayerRef(orgId, uid);
    const existingSnap = await ref.get();
    const existing = existingSnap.exists ? existingSnap.data() || {} : null;
    const now = new Date().toISOString();

    const record = {
      schemaVersion: 1,
      organizationId: orgId,
      organizationSlug: org.slug || '',
      organizationName: sanitizePublicOrganizerName(org.name, 'Organizador'),
      playerUid: uid,
      displayName: sanitizePlayerName(displayName || existing?.displayName, 'Jugador'),
      email: normalizeEmail(email || existing?.email || ''),
      source: existing?.source || String(source || 'self_follow'),
      autoJoinEnabled: true,
      tournamentsJoinedCount: Number(existing?.tournamentsJoinedCount) || 0,
      joinedAt: existing?.joinedAt || now,
      updatedAt: now,
    };

    await ref.set(record, { merge: true });
    return {
      ...normalizeDoc(ref.id, record),
      alreadyLinked: Boolean(existing),
      organization: toPublicOrganizationView(org),
    };
  }

  async function leaveStoreForPlayer({ organizationId, playerUid } = {}) {
    assertConnected();
    const orgId = String(organizationId || '').trim();
    const uid = String(playerUid || '').trim();
    if (!orgId || !uid) return false;
    const ref = getStorePlayerRef(orgId, uid);
    const snap = await ref.get();
    if (!snap.exists) return false;
    await ref.delete();
    return true;
  }

  async function isPlayerLinkedToStore(organizationId, playerUid) {
    assertConnected();
    const orgId = String(organizationId || '').trim();
    const uid = String(playerUid || '').trim();
    if (!orgId || !uid) return false;
    const snap = await getStorePlayerRef(orgId, uid).get();
    return snap.exists;
  }

  async function listPlayerStores(playerUid) {
    assertConnected();
    const uid = String(playerUid || '').trim();
    if (!uid) return [];
    const snap = await getDb()
      .collection(STORE_PLAYERS_COLLECTION)
      .where('playerUid', '==', uid)
      .get();

    const links = snap.docs.map((d) => normalizeDoc(d.id, d.data()));
    const out = [];
    for (const link of links) {
      const org =
        typeof getOrganization === 'function' ? await getOrganization(link.organizationId) : null;
      if (!org) continue;
      out.push({
        organizationId: link.organizationId,
        joinedAt: link.joinedAt || null,
        updatedAt: link.updatedAt || null,
        tournamentsJoinedCount: Number(link.tournamentsJoinedCount) || 0,
        autoJoinEnabled: link.autoJoinEnabled !== false,
        organization: toPublicOrganizationView(org),
      });
    }
    out.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    return out;
  }

  async function listStorePlayers(organizationId) {
    assertConnected();
    const orgId = String(organizationId || '').trim();
    if (!orgId) return [];
    const snap = await getDb()
      .collection(STORE_PLAYERS_COLLECTION)
      .where('organizationId', '==', orgId)
      .get();

    return snap.docs
      .map((d) => normalizeDoc(d.id, d.data()))
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  }

  async function assertNoOtherActiveTournament(readDoc, playerData, targetTournamentId) {
    const activeId = playerData?.activeTournamentId ? String(playerData.activeTournamentId).trim() : '';
    if (!activeId || activeId === String(targetTournamentId)) return;
    const otherSnap = await readDoc(getTournamentRef(activeId));
    if (!otherSnap || !otherSnap.exists) return;
    const otherStatus = normalizeTournamentStatus(otherSnap.data()?.status, 'draft');
    if (otherStatus === 'published' || otherStatus === 'in_progress') {
      throw makeHttpError(
        409,
        'Ya estás participando en otro torneo activo. Haz drop o espera a que termine.',
        'active_tournament_conflict'
      );
    }
  }

  async function registerPlayerForTournament({
    tournamentId,
    player,
    joinedVia = 'code',
    checkIn = false,
  } = {}) {
    assertConnected();
    const tid = String(tournamentId || '').trim();
    const uid = String(player?.uid || '').trim();
    if (!tid || !uid) throw makeHttpError(400, 'tournamentId y jugador requeridos');

    const safeVia = JOIN_SOURCES.includes(String(joinedVia)) ? String(joinedVia) : 'code';
    const tRef = getTournamentRef(tid);
    const regRef = getRegistrationRef(tid, uid);
    const playerRef = getPlayerRef(uid);

    return runTx(async (tx) => {
      const readDoc = (ref) => (tx ? tx.get(ref) : ref.get());
      const writeDoc = (ref, data, opts) => (tx ? tx.set(ref, data, opts) : ref.set(data, opts));

      const tSnap = await readDoc(tRef);
      if (!tSnap.exists) throw makeHttpError(404, 'Torneo no encontrado', 'tournament_not_found');

      const eventDoc = normalizeDoc(tSnap.id, tSnap.data());
      const status = normalizeTournamentStatus(eventDoc.status, 'draft');
      if (status === 'draft') {
        throw makeHttpError(404, 'Torneo no encontrado', 'tournament_not_found');
      }

      const orgId = String(eventDoc.organizationId || '').trim();
      const spRef = orgId ? getStorePlayerRef(orgId, uid) : null;
      const [regSnap, spSnap, playerSnap] = await Promise.all([
        readDoc(regRef),
        spRef ? readDoc(spRef) : Promise.resolve({ exists: false, data: () => ({}) }),
        readDoc(playerRef),
      ]);

      const existingReg = regSnap.exists ? normalizeDoc(regSnap.id, regSnap.data()) : null;
      const rules = normalizeTournamentRules(eventDoc.tournamentRules, eventDoc.format || 'commander');
      const wasLinkedToStore = Boolean(spSnap?.exists);
      const playerProfile = playerSnap.exists ? playerSnap.data() || {} : {};

      // Idempotent: already active in this tournament -> return cleanly without duplicating
      if (existingReg && existingReg.status !== 'dropped') {
        return {
          alreadyJoined: true,
          autoJoined: wasLinkedToStore,
          wasLinkedToStore,
          registration: existingReg,
          tournament: {
            ...toPublicTournamentView(eventDoc),
            joinCode: eventDoc.joinCode || null,
          },
        };
      }

      if (status === 'closed') {
        throw makeHttpError(400, 'Este torneo ya ha finalizado', 'tournament_closed');
      }
      if (status === 'in_progress' && !rules.allowLateEntry) {
        throw makeHttpError(
          400,
          'El torneo ya está en curso y no admite nuevas inscripciones',
          'tournament_in_progress'
        );
      }
      if (!rules.allowSelfJoin) {
        throw makeHttpError(
          403,
          'La inscripción automática está desactivada por el organizador',
          'self_join_disabled'
        );
      }

      const shouldCheckIn = Boolean(checkIn) || status === 'in_progress';
      if (shouldCheckIn) {
        await assertNoOtherActiveTournament(readDoc, playerProfile, tid);
      }

      const currentRegistered = Math.max(0, Math.floor(Number(eventDoc.registeredCount) || 0));
      const currentCheckedIn = Math.max(0, Math.floor(Number(eventDoc.checkedInCount) || 0));
      const capacity = Math.max(0, Math.floor(Number(eventDoc.capacity) || 0));
      if (capacity > 0 && currentRegistered >= capacity) {
        throw makeHttpError(409, 'El torneo ha alcanzado el aforo máximo', 'tournament_full');
      }

      const now = new Date().toISOString();
      const displayName = sanitizePlayerName(
        playerProfile.displayName || player.displayName || normalizeEmail(player.email).split('@')[0],
        'Jugador'
      );
      const email = normalizeEmail(player.email || playerProfile.email || '');
      const autoJoined =
        wasLinkedToStore && (safeVia === 'store_directory' || safeVia === 'store_auto');
      const effectiveVia = autoJoined ? 'store_auto' : safeVia;

      const regDoc = {
        schemaVersion: 1,
        tournamentId: tid,
        organizationId: orgId,
        participantId: uid,
        playerUid: uid,
        isGuest: false,
        displayName,
        email,
        guestEmail: '',
        status: shouldCheckIn ? 'checked_in' : 'registered',
        joinedVia: effectiveVia,
        paid: Boolean(existingReg?.paid),
        ...makeEmptyLiveStats(),
        registeredAt: existingReg?.registeredAt || now,
        checkedInAt: shouldCheckIn ? now : null,
        droppedAt: null,
        updatedAt: now,
      };

      const nextRegisteredCount = currentRegistered + 1;
      const nextCheckedInCount = currentCheckedIn + (shouldCheckIn ? 1 : 0);
      await writeDoc(regRef, regDoc);
      await writeDoc(
        tRef,
        {
          registeredCount: nextRegisteredCount,
          checkedInCount: nextCheckedInCount,
          updatedAt: now,
        },
        { merge: true }
      );
      if (shouldCheckIn) {
        await writeDoc(
          playerRef,
          { schemaVersion: 1, uid, activeTournamentId: tid, updatedAt: now },
          { merge: true }
        );
      }

      if (spRef) {
        const prevSp = spSnap.exists ? spSnap.data() || {} : null;
        await writeDoc(
          spRef,
          {
            schemaVersion: 1,
            organizationId: orgId,
            organizationSlug: eventDoc.organizationSlug || prevSp?.organizationSlug || '',
            organizationName: sanitizePublicOrganizerName(
              eventDoc.organizationName || prevSp?.organizationName,
              'Organizador'
            ),
            playerUid: uid,
            displayName,
            email,
            source: prevSp?.source || effectiveVia,
            autoJoinEnabled: true,
            tournamentsJoinedCount: (Number(prevSp?.tournamentsJoinedCount) || 0) + 1,
            joinedAt: prevSp?.joinedAt || now,
            updatedAt: now,
          },
          { merge: true }
        );
      }

      const updatedEvent = {
        ...eventDoc,
        registeredCount: nextRegisteredCount,
        checkedInCount: nextCheckedInCount,
        updatedAt: now,
      };
      return {
        alreadyJoined: false,
        autoJoined,
        wasLinkedToStore,
        registration: normalizeDoc(regRef.id, regDoc),
        tournament: {
          ...toPublicTournamentView(updatedEvent),
          joinCode: updatedEvent.joinCode || null,
        },
      };
    });
  }

  async function checkInPlayerForTournament({ tournamentId, playerUid } = {}) {
    assertConnected();
    const tid = String(tournamentId || '').trim();
    const uid = String(playerUid || '').trim();
    if (!tid || !uid) throw makeHttpError(400, 'tournamentId y playerUid requeridos');

    const tRef = getTournamentRef(tid);
    const regRef = getRegistrationRef(tid, uid);
    const playerRef = getPlayerRef(uid);

    return runTx(async (tx) => {
      const readDoc = (ref) => (tx ? tx.get(ref) : ref.get());
      const writeDoc = (ref, data, opts) => (tx ? tx.set(ref, data, opts) : ref.set(data, opts));

      const [tSnap, regSnap, playerSnap] = await Promise.all([
        readDoc(tRef),
        readDoc(regRef),
        readDoc(playerRef),
      ]);
      if (!tSnap.exists) throw makeHttpError(404, 'Torneo no encontrado', 'tournament_not_found');

      const eventDoc = normalizeDoc(tSnap.id, tSnap.data());
      const status = normalizeTournamentStatus(eventDoc.status, 'draft');
      if (status === 'draft') throw makeHttpError(404, 'Torneo no encontrado', 'tournament_not_found');
      if (status === 'closed') throw makeHttpError(400, 'Este torneo ya ha finalizado', 'tournament_closed');

      if (!regSnap.exists || regSnap.data()?.status === 'dropped') {
        throw makeHttpError(404, 'No estás inscrito en este torneo', 'registration_not_found');
      }

      const regDoc = normalizeDoc(regSnap.id, regSnap.data());
      const playerProfile = playerSnap.exists ? playerSnap.data() || {} : {};
      await assertNoOtherActiveTournament(readDoc, playerProfile, tid);

      const now = new Date().toISOString();
      const wasCheckedIn = regDoc.status === 'checked_in';
      const nextCheckedInCount = Math.max(
        0,
        Math.floor(Number(eventDoc.checkedInCount) || 0) + (wasCheckedIn ? 0 : 1)
      );

      if (!wasCheckedIn) {
        await writeDoc(
          regRef,
          { status: 'checked_in', checkedInAt: now, updatedAt: now },
          { merge: true }
        );
        await writeDoc(
          tRef,
          { checkedInCount: nextCheckedInCount, updatedAt: now },
          { merge: true }
        );
      }
      await writeDoc(
        playerRef,
        { schemaVersion: 1, uid, activeTournamentId: tid, updatedAt: now },
        { merge: true }
      );

      return {
        alreadyCheckedIn: wasCheckedIn,
        activeTournamentId: tid,
        registration: { ...regDoc, status: 'checked_in', checkedInAt: regDoc.checkedInAt || now, updatedAt: now },
        tournament: {
          ...toPublicTournamentView({ ...eventDoc, checkedInCount: nextCheckedInCount }),
          joinCode: eventDoc.joinCode || null,
        },
      };
    });
  }

  async function unregisterPlayerFromTournament({ tournamentId, playerUid } = {}) {
    assertConnected();
    const tid = String(tournamentId || '').trim();
    const uid = String(playerUid || '').trim();
    if (!tid || !uid) throw makeHttpError(400, 'tournamentId y playerUid requeridos');

    const tRef = getTournamentRef(tid);
    const regRef = getRegistrationRef(tid, uid);
    const playerRef = getPlayerRef(uid);

    return runTx(async (tx) => {
      const readDoc = (ref) => (tx ? tx.get(ref) : ref.get());
      const writeDoc = (ref, data, opts) => (tx ? tx.set(ref, data, opts) : ref.set(data, opts));
      const deleteDoc = (ref) => (tx ? tx.delete(ref) : ref.delete());

      const [tSnap, regSnap, playerSnap] = await Promise.all([
        readDoc(tRef),
        readDoc(regRef),
        readDoc(playerRef),
      ]);
      if (!tSnap.exists || !regSnap.exists) return { removed: false, dropped: false };

      const eventDoc = normalizeDoc(tSnap.id, tSnap.data());
      const regDoc = normalizeDoc(regSnap.id, regSnap.data());
      const status = normalizeTournamentStatus(eventDoc.status, 'draft');
      if (status === 'closed') {
        throw makeHttpError(400, 'No puedes darte de baja de un torneo finalizado');
      }

      const now = new Date().toISOString();
      const wasActive = regDoc.status !== 'dropped';
      const wasCheckedIn = regDoc.status === 'checked_in';
      const nextRegCount = Math.max(
        0,
        Math.floor(Number(eventDoc.registeredCount) || 0) - (wasActive ? 1 : 0)
      );
      const nextCheckedIn = Math.max(
        0,
        Math.floor(Number(eventDoc.checkedInCount) || 0) - (wasCheckedIn ? 1 : 0)
      );

      if (playerSnap.exists && String(playerSnap.data()?.activeTournamentId || '') === tid) {
        await writeDoc(playerRef, { activeTournamentId: null, updatedAt: now }, { merge: true });
      }

      if (status === 'in_progress') {
        await writeDoc(
          regRef,
          { status: 'dropped', droppedAt: now, updatedAt: now },
          { merge: true }
        );
        await writeDoc(
          tRef,
          { registeredCount: nextRegCount, checkedInCount: nextCheckedIn, updatedAt: now },
          { merge: true }
        );
        return { removed: false, dropped: true };
      }

      await deleteDoc(regRef);
      await writeDoc(
        tRef,
        { registeredCount: nextRegCount, checkedInCount: nextCheckedIn, updatedAt: now },
        { merge: true }
      );
      return { removed: true, dropped: false };
    });
  }

  async function findKnownPlayerByEmail(organizationId, normEmail) {
    if (!isValidEmail(normEmail)) return null;
    const db = getDb();

    // Check players/{uid} first
    const playersCol = db.collection(PLAYERS_COLLECTION);
    if (typeof playersCol.where === 'function') {
      const pSnap = await playersCol.where('email', '==', normEmail).limit(1).get();
      if (pSnap && !pSnap.empty) {
        const d = pSnap.docs[0];
        return { uid: d.id, ...(d.data() || {}) };
      }
    }

    // Check storePlayers for this org
    const spCol = db.collection(STORE_PLAYERS_COLLECTION);
    if (typeof spCol.where === 'function') {
      const spSnap = await spCol.where('organizationId', '==', organizationId).get();
      if (spSnap && !spSnap.empty) {
        const hit = spSnap.docs.find((d) => normalizeEmail(d.data()?.email || '') === normEmail);
        if (hit) {
          const data = hit.data() || {};
          return { uid: data.playerUid, displayName: data.displayName, email: data.email };
        }
      }
    }
    return null;
  }

  async function addStaffRegistration(
    tournamentId,
    { organizationId, playerUid = '', email = '', displayName = '', paid = false, checkedIn = false } = {}
  ) {
    assertConnected();
    const tid = String(tournamentId || '').trim();
    const orgId = String(organizationId || '').trim();
    if (!tid || !orgId) throw makeHttpError(400, 'tournamentId y organizationId requeridos');

    const cleanUid = String(playerUid || '').trim();
    const normEmail = normalizeEmail(email);
    if (email && !isValidEmail(normEmail)) {
      throw makeHttpError(400, 'Introduce un correo electrónico válido o déjalo vacío');
    }

    let resolvedUid = cleanUid;
    let resolvedName = String(displayName || '').trim().slice(0, 80);
    let resolvedEmail = normEmail;

    if (resolvedUid) {
      const [pSnap, spSnap] = await Promise.all([
        getPlayerRef(resolvedUid).get(),
        getStorePlayerRef(orgId, resolvedUid).get(),
      ]);
      const pData = pSnap.exists ? pSnap.data() || {} : {};
      const spData = spSnap.exists ? spSnap.data() || {} : {};
      if (!resolvedName) resolvedName = pData.displayName || spData.displayName || '';
      if (!resolvedEmail) resolvedEmail = normalizeEmail(pData.email || spData.email || '');
    } else if (normEmail) {
      const known = await findKnownPlayerByEmail(orgId, normEmail);
      if (known && known.uid) {
        resolvedUid = String(known.uid);
        if (!resolvedName) resolvedName = known.displayName || '';
      }
    }

    if (!resolvedUid && !resolvedName && !resolvedEmail) {
      throw makeHttpError(400, 'Indica el nombre o correo del jugador a inscribir');
    }

    // If guest with email, check if already registered in this tournament to stay idempotent
    let existingGuestId = '';
    if (!resolvedUid && resolvedEmail) {
      const existingRegs = await getDb()
        .collection(REGISTRATIONS_COLLECTION)
        .where('tournamentId', '==', tid)
        .get();
      const dup = existingRegs.docs.find(
        (d) => normalizeEmail(d.data()?.guestEmail || d.data()?.email || '') === resolvedEmail
      );
      if (dup) existingGuestId = String(dup.data()?.participantId || '');
    }

    const isGuest = !resolvedUid;
    const participantId =
      resolvedUid || existingGuestId || `guest_${crypto.randomBytes(4).toString('hex')}`;
    const finalName = sanitizePlayerName(
      resolvedName || (resolvedEmail ? resolvedEmail.split('@')[0] : ''),
      'Jugador invitado'
    );

    const tRef = getTournamentRef(tid);
    const regRef = getRegistrationRef(tid, participantId);
    const spRef = !isGuest ? getStorePlayerRef(orgId, resolvedUid) : null;
    const playerRef = !isGuest ? getPlayerRef(resolvedUid) : null;

    return runTx(async (tx) => {
      const readDoc = (ref) => (tx ? tx.get(ref) : ref.get());
      const writeDoc = (ref, data, opts) => (tx ? tx.set(ref, data, opts) : ref.set(data, opts));

      const [tSnap, regSnap, spSnap, playerSnap] = await Promise.all([
        readDoc(tRef),
        readDoc(regRef),
        spRef ? readDoc(spRef) : Promise.resolve({ exists: false, data: () => ({}) }),
        playerRef ? readDoc(playerRef) : Promise.resolve({ exists: false, data: () => ({}) }),
      ]);

      if (!tSnap.exists) return null;
      const eventDoc = normalizeDoc(tSnap.id, tSnap.data());
      if (String(eventDoc.organizationId || '') !== orgId) return null;
      if (normalizeTournamentStatus(eventDoc.status, 'draft') === 'closed') {
        throw makeHttpError(400, 'No se pueden añadir jugadores a un torneo cerrado');
      }

      const existing = regSnap.exists ? normalizeDoc(regSnap.id, regSnap.data()) : null;
      if (existing && existing.status !== 'dropped') {
        return { alreadyJoined: true, registration: existing };
      }

      if (!isGuest && checkedIn) {
        await assertNoOtherActiveTournament(
          readDoc,
          playerSnap.exists ? playerSnap.data() || {} : {},
          tid
        );
      }

      const now = new Date().toISOString();
      const targetStatus = checkedIn ? 'checked_in' : 'registered';
      const regDoc = {
        schemaVersion: 1,
        tournamentId: tid,
        organizationId: orgId,
        participantId,
        playerUid: isGuest ? null : resolvedUid,
        isGuest,
        displayName: finalName,
        email: resolvedEmail,
        guestEmail: isGuest ? resolvedEmail : '',
        status: targetStatus,
        joinedVia: 'store_staff',
        paid: Boolean(paid),
        ...makeEmptyLiveStats(),
        registeredAt: existing?.registeredAt || now,
        checkedInAt: checkedIn ? now : null,
        droppedAt: null,
        updatedAt: now,
      };

      const nextRegisteredCount = Math.max(0, Math.floor(Number(eventDoc.registeredCount) || 0)) + 1;
      const nextCheckedInCount =
        Math.max(0, Math.floor(Number(eventDoc.checkedInCount) || 0)) + (checkedIn ? 1 : 0);

      await writeDoc(regRef, regDoc);
      await writeDoc(
        tRef,
        {
          registeredCount: nextRegisteredCount,
          checkedInCount: nextCheckedInCount,
          updatedAt: now,
        },
        { merge: true }
      );
      if (!isGuest && checkedIn && playerRef) {
        await writeDoc(
          playerRef,
          { schemaVersion: 1, uid: resolvedUid, activeTournamentId: tid, updatedAt: now },
          { merge: true }
        );
      }

      if (spRef) {
        const prevSp = spSnap.exists ? spSnap.data() || {} : null;
        await writeDoc(
          spRef,
          {
            schemaVersion: 1,
            organizationId: orgId,
            organizationSlug: eventDoc.organizationSlug || prevSp?.organizationSlug || '',
            organizationName: sanitizePublicOrganizerName(
              eventDoc.organizationName || prevSp?.organizationName,
              'Organizador'
            ),
            playerUid: resolvedUid,
            displayName: finalName,
            email: resolvedEmail || prevSp?.email || '',
            source: prevSp?.source || 'store_staff',
            autoJoinEnabled: true,
            tournamentsJoinedCount: (Number(prevSp?.tournamentsJoinedCount) || 0) + 1,
            joinedAt: prevSp?.joinedAt || now,
            updatedAt: now,
          },
          { merge: true }
        );
      }

      return { alreadyJoined: false, registration: normalizeDoc(regRef.id, regDoc) };
    });
  }

  async function updateStaffRegistration(
    tournamentId,
    participantId,
    patch = {},
    { organizationId } = {}
  ) {
    assertConnected();
    const tid = String(tournamentId || '').trim();
    const pid = String(participantId || '').trim();
    const orgId = String(organizationId || '').trim();
    if (!tid || !pid || !orgId) return null;

    const tRef = getTournamentRef(tid);
    const regRef = getRegistrationRef(tid, pid);

    return runTx(async (tx) => {
      const readDoc = (ref) => (tx ? tx.get(ref) : ref.get());
      const writeDoc = (ref, data, opts) => (tx ? tx.set(ref, data, opts) : ref.set(data, opts));

      const [tSnap, regSnap] = await Promise.all([readDoc(tRef), readDoc(regRef)]);
      if (!tSnap.exists || !regSnap.exists) return null;

      const eventDoc = normalizeDoc(tSnap.id, tSnap.data());
      if (String(eventDoc.organizationId || '') !== orgId) return null;
      const existing = normalizeDoc(regSnap.id, regSnap.data());
      if (String(existing.organizationId || '') !== orgId) return null;

      const playerUid = existing.playerUid ? String(existing.playerUid) : '';
      const playerRef = playerUid ? getPlayerRef(playerUid) : null;
      const playerSnap = playerRef ? await readDoc(playerRef) : null;

      const now = new Date().toISOString();
      const nextPatch = { updatedAt: now };

      let regDelta = 0;
      let checkDelta = 0;

      if ('status' in patch && patch.status !== undefined) {
        const nextStatus = String(patch.status).trim().toLowerCase();
        if (!REGISTRATION_STATUSES.includes(nextStatus)) {
          throw makeHttpError(
            400,
            `Estado inválido. Valores permitidos: ${REGISTRATION_STATUSES.join(', ')}`
          );
        }
        const prevStatus = existing.status || 'registered';
        if (nextStatus !== prevStatus) {
          if (nextStatus === 'checked_in' && playerRef) {
            await assertNoOtherActiveTournament(
              readDoc,
              playerSnap?.exists ? playerSnap.data() || {} : {},
              tid
            );
          }

          const prevActive = prevStatus !== 'dropped';
          const nextActive = nextStatus !== 'dropped';
          if (!prevActive && nextActive) regDelta = 1;
          else if (prevActive && !nextActive) regDelta = -1;

          const prevChecked = prevStatus === 'checked_in';
          const nextChecked = nextStatus === 'checked_in';
          if (!prevChecked && nextChecked) checkDelta = 1;
          else if (prevChecked && !nextChecked) checkDelta = -1;

          nextPatch.status = nextStatus;
          if (nextStatus === 'checked_in') {
            nextPatch.checkedInAt = now;
            if (playerRef) {
              await writeDoc(
                playerRef,
                { schemaVersion: 1, uid: playerUid, activeTournamentId: tid, updatedAt: now },
                { merge: true }
              );
            }
          }
          if (nextStatus === 'dropped') {
            nextPatch.droppedAt = now;
            if (playerRef && playerSnap?.exists && String(playerSnap.data()?.activeTournamentId || '') === tid) {
              await writeDoc(playerRef, { activeTournamentId: null, updatedAt: now }, { merge: true });
            }
          }
          if (nextStatus === 'registered') {
            nextPatch.droppedAt = null;
            if (playerRef && playerSnap?.exists && String(playerSnap.data()?.activeTournamentId || '') === tid) {
              await writeDoc(playerRef, { activeTournamentId: null, updatedAt: now }, { merge: true });
            }
          }
        }
      }

      if ('paid' in patch && patch.paid !== undefined) {
        if (typeof patch.paid !== 'boolean') {
          throw makeHttpError(400, 'El campo paid debe ser booleano');
        }
        nextPatch.paid = patch.paid;
      }

      if ('displayName' in patch && patch.displayName !== undefined) {
        const cleanName = String(patch.displayName).trim().slice(0, 80);
        if (!cleanName) throw makeHttpError(400, 'El nombre no puede estar vacío');
        nextPatch.displayName = cleanName;
      }

      await writeDoc(regRef, nextPatch, { merge: true });

      if (regDelta !== 0 || checkDelta !== 0) {
        await writeDoc(
          tRef,
          {
            registeredCount: Math.max(
              0,
              Math.floor(Number(eventDoc.registeredCount) || 0) + regDelta
            ),
            checkedInCount: Math.max(
              0,
              Math.floor(Number(eventDoc.checkedInCount) || 0) + checkDelta
            ),
            updatedAt: now,
          },
          { merge: true }
        );
      }

      return { ...existing, ...nextPatch };
    });
  }

  async function removeStaffRegistration(tournamentId, participantId, { organizationId } = {}) {
    assertConnected();
    const tid = String(tournamentId || '').trim();
    const pid = String(participantId || '').trim();
    const orgId = String(organizationId || '').trim();
    if (!tid || !pid || !orgId) return null;

    const tRef = getTournamentRef(tid);
    const regRef = getRegistrationRef(tid, pid);

    return runTx(async (tx) => {
      const readDoc = (ref) => (tx ? tx.get(ref) : ref.get());
      const writeDoc = (ref, data, opts) => (tx ? tx.set(ref, data, opts) : ref.set(data, opts));
      const deleteDoc = (ref) => (tx ? tx.delete(ref) : ref.delete());

      const [tSnap, regSnap] = await Promise.all([readDoc(tRef), readDoc(regRef)]);
      if (!tSnap.exists || !regSnap.exists) return null;

      const eventDoc = normalizeDoc(tSnap.id, tSnap.data());
      if (String(eventDoc.organizationId || '') !== orgId) return null;
      const regDoc = normalizeDoc(regSnap.id, regSnap.data());
      const status = normalizeTournamentStatus(eventDoc.status, 'draft');

      const now = new Date().toISOString();
      const playerUid = regDoc.playerUid ? String(regDoc.playerUid) : '';
      if (playerUid) {
        const playerRef = getPlayerRef(playerUid);
        const playerSnap = await readDoc(playerRef);
        if (playerSnap.exists && String(playerSnap.data()?.activeTournamentId || '') === tid) {
          await writeDoc(playerRef, { activeTournamentId: null, updatedAt: now }, { merge: true });
        }
      }
      const wasActive = regDoc.status !== 'dropped';
      const wasCheckedIn = regDoc.status === 'checked_in';
      const nextRegCount = Math.max(
        0,
        Math.floor(Number(eventDoc.registeredCount) || 0) - (wasActive ? 1 : 0)
      );
      const nextCheckedIn = Math.max(
        0,
        Math.floor(Number(eventDoc.checkedInCount) || 0) - (wasCheckedIn ? 1 : 0)
      );

      if (status === 'in_progress' || status === 'closed') {
        await writeDoc(
          regRef,
          { status: 'dropped', droppedAt: now, updatedAt: now },
          { merge: true }
        );
        await writeDoc(
          tRef,
          { registeredCount: nextRegCount, checkedInCount: nextCheckedIn, updatedAt: now },
          { merge: true }
        );
        return { removed: false, dropped: true };
      }

      await deleteDoc(regRef);
      await writeDoc(
        tRef,
        { registeredCount: nextRegCount, checkedInCount: nextCheckedIn, updatedAt: now },
        { merge: true }
      );
      return { removed: true, dropped: false };
    });
  }

  async function listTournamentRegistrations(tournamentId, { organizationId } = {}) {
    assertConnected();
    const tid = String(tournamentId || '').trim();
    if (!tid) return null;

    if (organizationId) {
      const tSnap = await getTournamentRef(tid).get();
      if (!tSnap.exists) return null;
      if (String(tSnap.data()?.organizationId || '') !== String(organizationId).trim()) {
        return null;
      }
    }

    const snap = await getDb()
      .collection(REGISTRATIONS_COLLECTION)
      .where('tournamentId', '==', tid)
      .get();

    return snap.docs
      .map((d) => normalizeDoc(d.id, d.data()))
      .sort((a, b) => String(a.registeredAt || '').localeCompare(String(b.registeredAt || '')));
  }

  async function getPlayerRegistrationForTournament(tournamentId, playerUid) {
    assertConnected();
    const tid = String(tournamentId || '').trim();
    const uid = String(playerUid || '').trim();
    if (!tid || !uid) return null;
    const snap = await getRegistrationRef(tid, uid).get();
    if (!snap.exists) return null;
    return normalizeDoc(snap.id, snap.data());
  }

  async function listPlayerRegistrations(playerUid) {
    assertConnected();
    const uid = String(playerUid || '').trim();
    if (!uid) return [];

    const db = getDb();
    const snap = await db
      .collection(REGISTRATIONS_COLLECTION)
      .where('playerUid', '==', uid)
      .get();

    const regs = snap.docs
      .map((d) => normalizeDoc(d.id, d.data()))
      .sort((a, b) => String(b.registeredAt || '').localeCompare(String(a.registeredAt || '')));

    if (regs.length === 0) return [];

    const refs = regs.map((r) => getTournamentRef(r.tournamentId));
    const tSnaps =
      typeof db.getAll === 'function'
        ? await db.getAll(...refs)
        : await Promise.all(refs.map((r) => r.get()));

    const tById = new Map();
    for (const s of tSnaps) {
      if (s && s.exists) {
        tById.set(String(s.id), normalizeDoc(s.id, s.data()));
      }
    }

    const items = [];
    for (const reg of regs) {
      const ev = tById.get(String(reg.tournamentId));
      if (!ev) continue;
      if (normalizeTournamentStatus(ev.status, 'draft') === 'draft') continue;
      items.push({
        registration: {
          id: reg.id,
          tournamentId: reg.tournamentId,
          participantId: reg.participantId,
          displayName: reg.displayName,
          status: reg.status,
          joinedVia: reg.joinedVia,
          paid: Boolean(reg.paid),
          registeredAt: reg.registeredAt || null,
          checkedInAt: reg.checkedInAt || null,
          droppedAt: reg.droppedAt || null,
        },
        tournament: {
          ...toPublicTournamentView(ev),
          joinCode: ev.joinCode || null,
        },
      });
    }

    return items;
  }

  return {
    ensureTournamentJoinCode,
    regenerateTournamentJoinCode,
    resolveTournamentByJoinCode,
    ensurePlayerProfile,
    getPlayerProfile,
    updatePlayerProfile,
    joinStoreForPlayer,
    leaveStoreForPlayer,
    isPlayerLinkedToStore,
    listPlayerStores,
    listStorePlayers,
    registerPlayerForTournament,
    checkInPlayerForTournament,
    unregisterPlayerFromTournament,
    addStaffRegistration,
    updateStaffRegistration,
    removeStaffRegistration,
    listTournamentRegistrations,
    getPlayerRegistrationForTournament,
    listPlayerRegistrations,
  };
}
