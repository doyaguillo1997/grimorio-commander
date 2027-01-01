import {
  WORKSPACE_ROLES,
  emailToDocId,
  isValidEmail,
  normalizeEmail,
} from '../../lib/admin-metrics.mjs';
import {
  DEFAULT_TOURNAMENT_PUBLIC_VISIBILITY,
  TOURNAMENT_VISIBILITY_KEYS,
  buildOrganizationSlugCandidates,
  isEmailLikeName,
  isValidOrganizationSlug,
  normalizeTournamentPublicVisibility,
  sanitizePublicOrganizerName,
  toPublicOrganizationView,
} from '../../lib/tournament-privacy.mjs';
import {
  INVITATIONS_COLLECTION,
  MEMBERSHIPS_COLLECTION,
  ORGANIZATIONS_COLLECTION,
  ORGANIZATION_SLUGS_COLLECTION,
  ORGANIZATION_TYPES,
  STORES_COLLECTION,
  TOURNAMENTS_COLLECTION,
  defaultOrgIdForUser,
  invitationDocId,
  membershipDocId,
  normalizeDoc,
} from './collections.mjs';

const ORG_TYPE_SEARCH_ALIASES = {
  store: 'tienda store comercio',
  club: 'club asociacion',
  organizer: 'organizador organizacion organizer',
};

function normalizeSearchText(val) {
  return String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function createOrgsAndMembersRepo({ getDb, assertConnected }) {
  function getOrgDocRef(orgId) {
    return getDb().collection(ORGANIZATIONS_COLLECTION).doc(String(orgId));
  }

  async function getOrganization(organizationId) {
    assertConnected();
    if (!organizationId) return null;
    const snap = await getOrgDocRef(organizationId).get();
    if (!snap.exists) return null;
    return normalizeDoc(snap.id, snap.data());
  }

  async function ensureDefaultOrganization(uid, ownerMeta = {}) {
    assertConnected();
    const ownerUid = String(uid || '').trim();
    if (!ownerUid) throw new Error('uid requerido');
    const orgId = defaultOrgIdForUser(ownerUid);
    const orgRef = getOrgDocRef(orgId);
    const memRef = getDb().collection(MEMBERSHIPS_COLLECTION).doc(membershipDocId(orgId, ownerUid));
    const now = new Date().toISOString();

    const snap = await orgRef.get();
    const ownerEmail = ownerMeta?.email ? normalizeEmail(ownerMeta.email).slice(0, 160) : '';
    const ownerName = ownerMeta?.displayName ? String(ownerMeta.displayName).trim().slice(0, 100) : '';

    if (!snap.exists) {
      const safeName = sanitizePublicOrganizerName(ownerName, 'Mi tienda');
      const orgDoc = {
        schemaVersion: 1,
        type: 'organizer',
        storeId: null,
        verificationLevel: 'unverified',
        allowInPublicDirectory: true,
        name: safeName,
        nameLower: safeName.toLowerCase(),
        slug: null,
        listed: false,
        ownerUid,
        ownerEmail,
        ownerName,
        city: '',
        country: '',
        zoneCode: '',
        description: '',
        logoUrl: '',
        currency: 'eur',
        defaultPublicVisibility: { ...DEFAULT_TOURNAMENT_PUBLIC_VISIBILITY },
        billing: { planTier: null, status: 'active' },
        createdAt: now,
        updatedAt: now,
      };
      await Promise.all([
        orgRef.set(orgDoc, { merge: true }),
        memRef.set(
          {
            schemaVersion: 1,
            organizationId: orgId,
            uid: ownerUid,
            email: ownerEmail,
            displayName: ownerName,
            role: 'owner',
            status: 'active',
            invitedBy: '',
            createdAt: now,
            updatedAt: now,
          },
          { merge: true }
        ),
      ]);
      return normalizeDoc(orgId, orgDoc);
    }

    const patch = {};
    const existing = snap.data() || {};
    if (ownerEmail && !existing.ownerEmail) patch.ownerEmail = ownerEmail;
    if (ownerName && !existing.ownerName) patch.ownerName = ownerName;
    if (
      ownerName &&
      !isEmailLikeName(ownerName) &&
      (!existing.name || existing.name === 'Mi tienda' || isEmailLikeName(existing.name))
    ) {
      const safeName = sanitizePublicOrganizerName(ownerName, 'Mi tienda');
      patch.name = safeName;
      patch.nameLower = safeName.toLowerCase();
    }
    if (Object.keys(patch).length > 0) {
      patch.updatedAt = now;
      await orgRef.set(patch, { merge: true });
    }
    return normalizeDoc(orgId, { ...existing, ...patch });
  }

  async function createOrganization({
    ownerUid,
    name,
    type = 'store',
    zoneCode = '',
    city = '',
    country = '',
    description = '',
    logoUrl = '',
    currency = 'eur',
    ownerMeta = {},
  } = {}) {
    assertConnected();
    const cleanOwner = String(ownerUid || '').trim();
    if (!cleanOwner) throw new Error('ownerUid requerido');
    const orgType = ORGANIZATION_TYPES.includes(String(type)) ? String(type) : 'store';
    const safeName = sanitizePublicOrganizerName(name || ownerMeta?.displayName, 'Nueva organización');
    const now = new Date().toISOString();
    const orgRef = getDb().collection(ORGANIZATIONS_COLLECTION).doc();
    const orgDoc = {
      schemaVersion: 1,
      type: orgType,
      name: safeName,
      nameLower: safeName.toLowerCase(),
      slug: null,
      listed: false,
      ownerUid: cleanOwner,
      ownerEmail: ownerMeta?.email ? normalizeEmail(ownerMeta.email).slice(0, 160) : '',
      ownerName: ownerMeta?.displayName ? String(ownerMeta.displayName).trim().slice(0, 100) : '',
      city: String(city || '').trim().slice(0, 80),
      country: String(country || '').trim().slice(0, 80),
      zoneCode: String(zoneCode || '').trim().slice(0, 24),
      description: String(description || '').trim().slice(0, 500),
      logoUrl: String(logoUrl || '').trim().slice(0, 400),
      currency: String(currency || 'eur').toLowerCase() === 'usd' ? 'usd' : 'eur',
      defaultPublicVisibility: { ...DEFAULT_TOURNAMENT_PUBLIC_VISIBILITY },
      billing: { planTier: null, status: 'active' },
      createdAt: now,
      updatedAt: now,
    };
    const memRef = getDb().collection(MEMBERSHIPS_COLLECTION).doc(membershipDocId(orgRef.id, cleanOwner));
    await Promise.all([
      orgRef.set(orgDoc),
      memRef.set({
        schemaVersion: 1,
        organizationId: orgRef.id,
        uid: cleanOwner,
        email: orgDoc.ownerEmail,
        displayName: orgDoc.ownerName,
        role: 'owner',
        status: 'active',
        invitedBy: '',
        createdAt: now,
        updatedAt: now,
      }),
    ]);
    return normalizeDoc(orgRef.id, orgDoc);
  }

  async function syncOrgSnapshotToTournaments(organizationId, snapshotPatch) {
    const db = getDb();
    const tCol = db.collection(TOURNAMENTS_COLLECTION);
    if (typeof tCol.where !== 'function') return;
    const snap = await tCol.where('organizationId', '==', organizationId).get();
    if (!snap || snap.empty) return;
    const syncStatuses = new Set(['draft', 'published', 'in_progress']);
    const targets = snap.docs.filter((d) => syncStatuses.has(String(d.data()?.status || 'draft')));
    if (targets.length === 0) return;
    const now = new Date().toISOString();
    for (let i = 0; i < targets.length; i += 400) {
      const chunk = targets.slice(i, i + 400);
      if (typeof db.batch === 'function') {
        const batch = db.batch();
        for (const doc of chunk) {
          batch.set(doc.ref, { ...snapshotPatch, updatedAt: now }, { merge: true });
        }
        await batch.commit();
      } else {
        await Promise.all(
          chunk.map((doc) => doc.ref.set({ ...snapshotPatch, updatedAt: now }, { merge: true }))
        );
      }
    }
  }

  async function updateOrganizationProfile(
    organizationId,
    patch = {},
    { ownerUid = '', ownerMeta = {}, sanitizeHttpsUrl = (v) => v } = {}
  ) {
    assertConnected();
    const db = getDb();
    const orgId = String(organizationId || '').trim();
    if (!orgId) {
      const err = new Error('organizationId requerido');
      err.statusCode = 400;
      throw err;
    }

    if (ownerUid && orgId === defaultOrgIdForUser(ownerUid)) {
      await ensureDefaultOrganization(ownerUid, ownerMeta);
    }

    const orgRef = getOrgDocRef(orgId);
    const makeHttpError = (statusCode, message) => {
      const err = new Error(message);
      err.statusCode = statusCode;
      return err;
    };

    const runUpdate = async (tx) => {
      const readDoc = async (ref) => (tx ? tx.get(ref) : ref.get());
      const writeDoc = (ref, data, opts) => (tx ? tx.set(ref, data, opts) : ref.set(data, opts));
      const deleteDoc = (ref) => (tx ? tx.delete(ref) : ref.delete());

      const orgSnap = await readDoc(orgRef);
      if (!orgSnap.exists) {
        throw makeHttpError(404, 'Organización no encontrada');
      }
      const existing = orgSnap.data() || {};
      const prevSlug = existing.slug ? String(existing.slug).trim().toLowerCase() : null;
      const now = new Date().toISOString();
      const updatePatch = {};

      if ('name' in patch) {
        const rawName = String(patch.name ?? '').trim().slice(0, 120);
        if (!rawName || isEmailLikeName(rawName)) {
          throw makeHttpError(400, 'El nombre público no puede estar vacío ni contener un correo electrónico');
        }
        updatePatch.name = rawName;
        updatePatch.nameLower = rawName.toLowerCase();
      }

      if ('type' in patch) {
        const t = String(patch.type || '').trim().toLowerCase();
        if (!ORGANIZATION_TYPES.includes(t)) {
          throw makeHttpError(400, `Tipo de organización inválido. Valores permitidos: ${ORGANIZATION_TYPES.join(', ')}`);
        }
        updatePatch.type = t;
      }

      if ('listed' in patch) {
        if (typeof patch.listed !== 'boolean') {
          throw makeHttpError(400, 'El campo listed debe ser booleano');
        }
        updatePatch.listed = patch.listed;
        if (!('allowInPublicDirectory' in patch)) {
          updatePatch.allowInPublicDirectory = patch.listed;
        }
      }

      if ('allowInPublicDirectory' in patch) {
        if (typeof patch.allowInPublicDirectory !== 'boolean') {
          throw makeHttpError(400, 'El campo allowInPublicDirectory debe ser booleano');
        }
        updatePatch.allowInPublicDirectory = patch.allowInPublicDirectory;
        if (!('listed' in patch) && patch.allowInPublicDirectory === false) {
          updatePatch.listed = false;
        }
      }

      let nextSlug = prevSlug;
      if ('slug' in patch) {
        if (patch.slug === null || String(patch.slug).trim() === '') {
          nextSlug = null;
        } else {
          const candidate = String(patch.slug).trim().toLowerCase();
          if (!isValidOrganizationSlug(candidate)) {
            throw makeHttpError(
              400,
              'Slug inválido o reservado. Usa 3-64 caracteres en minúscula, números y guiones.'
            );
          }
          nextSlug = candidate;
        }
        updatePatch.slug = nextSlug;
      }

      if ('city' in patch) {
        updatePatch.city = String(patch.city ?? '').trim().slice(0, 80);
      }
      if ('country' in patch) {
        updatePatch.country = String(patch.country ?? '').trim().slice(0, 80);
      }
      if ('zoneCode' in patch) {
        updatePatch.zoneCode = String(patch.zoneCode ?? '').trim().slice(0, 24);
      }
      if ('description' in patch) {
        updatePatch.description = String(patch.description ?? '').trim().slice(0, 500);
      }
      if ('logoUrl' in patch) {
        const rawLogo = String(patch.logoUrl ?? '').trim();
        if (!rawLogo) {
          updatePatch.logoUrl = '';
        } else {
          const safeLogo = sanitizeHttpsUrl(rawLogo);
          if (!safeLogo) {
            throw makeHttpError(400, 'El logo debe ser una URL HTTPS válida');
          }
          updatePatch.logoUrl = safeLogo.slice(0, 400);
        }
      }
      if ('currency' in patch) {
        const cur = String(patch.currency || '').trim().toLowerCase();
        if (!['eur', 'usd'].includes(cur)) {
          throw makeHttpError(400, 'Divisa inválida. Valores permitidos: eur, usd');
        }
        updatePatch.currency = cur;
      }
      if ('defaultPublicVisibility' in patch) {
        if (
          !patch.defaultPublicVisibility ||
          typeof patch.defaultPublicVisibility !== 'object' ||
          Array.isArray(patch.defaultPublicVisibility)
        ) {
          throw makeHttpError(400, 'defaultPublicVisibility debe ser un objeto');
        }
        for (const key of TOURNAMENT_VISIBILITY_KEYS) {
          if (key in patch.defaultPublicVisibility && typeof patch.defaultPublicVisibility[key] !== 'boolean') {
            throw makeHttpError(400, `defaultPublicVisibility.${key} debe ser booleano`);
          }
        }
        updatePatch.defaultPublicVisibility = normalizeTournamentPublicVisibility(
          patch.defaultPublicVisibility,
          existing.defaultPublicVisibility
        );
      }

      const nextName = 'name' in updatePatch ? updatePatch.name : String(existing.name || '').trim();
      const nextListed = 'listed' in updatePatch ? updatePatch.listed : Boolean(existing.listed);
      const nextAllowDir =
        'allowInPublicDirectory' in updatePatch
          ? updatePatch.allowInPublicDirectory
          : existing.allowInPublicDirectory !== false;

      if (nextName && !isEmailLikeName(nextName)) {
        updatePatch.nameLower = nextName.toLowerCase();
      }

      if (nextListed) {
        if (!isValidOrganizationSlug(nextSlug)) {
          throw makeHttpError(400, 'Para aparecer en el buscador público necesitas definir un slug válido');
        }
        if (!nextName || isEmailLikeName(nextName)) {
          throw makeHttpError(400, 'Para aparecer en el buscador público necesitas un nombre comercial sin @');
        }
      }

      if (nextSlug !== prevSlug) {
        const nextSlugRef = nextSlug ? db.collection(ORGANIZATION_SLUGS_COLLECTION).doc(nextSlug) : null;
        const prevSlugRef = prevSlug ? db.collection(ORGANIZATION_SLUGS_COLLECTION).doc(prevSlug) : null;
        const [nextSlugSnap, prevSlugSnap] = await Promise.all([
          nextSlugRef ? readDoc(nextSlugRef) : Promise.resolve(null),
          prevSlugRef ? readDoc(prevSlugRef) : Promise.resolve(null),
        ]);

        if (nextSlugRef && nextSlugSnap?.exists && String(nextSlugSnap.data()?.organizationId || '') !== orgId) {
          throw makeHttpError(409, 'Ese slug público ya está en uso');
        }
        if (nextSlugRef) {
          await writeDoc(
            nextSlugRef,
            {
              schemaVersion: 1,
              slug: nextSlug,
              organizationId: orgId,
              updatedAt: now,
            },
            { merge: true }
          );
        }
        if (prevSlugRef && prevSlugSnap?.exists && String(prevSlugSnap.data()?.organizationId || '') === orgId) {
          await deleteDoc(prevSlugRef);
        }
      } else if (nextSlug && isValidOrganizationSlug(nextSlug)) {
        // Self-heal missing organizationSlugs entry for legacy docs
        const slugRef = db.collection(ORGANIZATION_SLUGS_COLLECTION).doc(nextSlug);
        const slugSnap = await readDoc(slugRef);
        if (!slugSnap.exists) {
          await writeDoc(
            slugRef,
            {
              schemaVersion: 1,
              slug: nextSlug,
              organizationId: orgId,
              updatedAt: now,
            },
            { merge: true }
          );
        }
      }

      updatePatch.updatedAt = now;
      await writeDoc(orgRef, updatePatch, { merge: true });

      if (existing.storeId && ('listed' in updatePatch || 'allowInPublicDirectory' in updatePatch)) {
        const storeRef = db.collection(STORES_COLLECTION).doc(String(existing.storeId));
        await writeDoc(
          storeRef,
          {
            allowInPublicDirectory: Boolean(nextListed && nextAllowDir),
            updatedAt: now,
          },
          { merge: true }
        );
      }

      const nextOrg = { ...existing, ...updatePatch };
      const effectiveListed = Boolean(nextOrg.listed && nextOrg.allowInPublicDirectory !== false);
      const prevEffectiveListed = Boolean(existing.listed && existing.allowInPublicDirectory !== false);
      const snapshotChanged =
        (nextSlug || '') !== (prevSlug || '') ||
        sanitizePublicOrganizerName(nextOrg.name, '') !== sanitizePublicOrganizerName(existing.name, '') ||
        effectiveListed !== prevEffectiveListed ||
        String(nextOrg.zoneCode || '') !== String(existing.zoneCode || '');

      return {
        org: normalizeDoc(orgId, nextOrg),
        snapshotChanged,
        snapshotPatch: {
          organizationSlug: nextSlug || '',
          organizationName: sanitizePublicOrganizerName(nextOrg.name, ''),
          organizationListed: effectiveListed,
          zoneCode: String(nextOrg.zoneCode || ''),
        },
      };
    };

    const result =
      typeof db.runTransaction === 'function'
        ? await db.runTransaction((tx) => runUpdate(tx))
        : await runUpdate(null);

    if (result.snapshotChanged) {
      await syncOrgSnapshotToTournaments(orgId, result.snapshotPatch);
    }

    return result.org;
  }

  async function checkOrganizationSlugAvailability(rawSlug, { organizationId = '' } = {}) {
    assertConnected();
    const candidate = String(rawSlug || '').trim().toLowerCase();
    if (!isValidOrganizationSlug(candidate)) {
      return {
        slug: candidate,
        valid: false,
        available: false,
        ownedBySelf: false,
        reason: 'Usa 3-64 letras minúsculas, números y guiones (no reservados).',
      };
    }
    const snap = await getDb().collection(ORGANIZATION_SLUGS_COLLECTION).doc(candidate).get();
    const ownedBySelf =
      snap.exists && String(snap.data()?.organizationId || '') === String(organizationId || '');
    const available = !snap.exists || ownedBySelf;
    return {
      slug: candidate,
      valid: true,
      available,
      ownedBySelf,
      reason: available ? '' : 'Ese slug público ya está en uso.',
    };
  }

  async function suggestUniqueOrganizationSlug({
    name = '',
    email = '',
    organizationId = '',
    isStore = false,
  } = {}) {
    assertConnected();
    const col = getDb().collection(ORGANIZATION_SLUGS_COLLECTION);
    const candidates = buildOrganizationSlugCandidates({ name, email, organizationId, isStore });
    for (const candidate of candidates) {
      const snap = await col.doc(candidate).get();
      if (!snap.exists || String(snap.data()?.organizationId || '') === String(organizationId || '')) {
        return candidate;
      }
    }
    return `${isStore ? 'tienda' : 'org'}-${Date.now().toString(36).slice(-6)}`;
  }

  async function resolveListedOrganizationBySlug(slug) {
    assertConnected();
    const db = getDb();
    const normSlug = String(slug || '').trim().toLowerCase();
    if (!isValidOrganizationSlug(normSlug)) return null;

    const slugSnap = await db.collection(ORGANIZATION_SLUGS_COLLECTION).doc(normSlug).get();
    if (!slugSnap.exists) return null;
    const orgId = String(slugSnap.data()?.organizationId || '').trim();
    if (!orgId) return null;

    const orgSnap = await getOrgDocRef(orgId).get();
    if (!orgSnap.exists) return null;
    const org = normalizeDoc(orgSnap.id, orgSnap.data());
    if (
      org.listed !== true ||
      org.allowInPublicDirectory === false ||
      String(org.slug || '').toLowerCase() !== normSlug
    ) {
      return null;
    }
    return { organizationId: orgId, org };
  }

  async function getPublicOrganizationBySlug(slug) {
    const resolved = await resolveListedOrganizationBySlug(slug);
    if (!resolved) return null;
    return toPublicOrganizationView(resolved.org);
  }

  async function searchPublicOrganizations({ q = '', zoneCode = '', type = '', limit = 50 } = {}) {
    assertConnected();
    const db = getDb();
    const safeLimit = Number.isFinite(Number(limit))
      ? Math.min(200, Math.max(1, Math.trunc(Number(limit))))
      : 50;

    // Query solely by listed == true without orderBy('nameLower') so legacy docs
    // missing nameLower are never silently excluded by Firestore.
    const snap = await db.collection(ORGANIZATIONS_COLLECTION).where('listed', '==', true).get();
    const zoneNorm = normalizeSearchText(zoneCode);
    const orgType = String(type || '').trim().toLowerCase();
    const qNorm = normalizeSearchText(q);

    return snap.docs
      .map((doc) => doc.data() || {})
      .filter(
        (org) =>
          org.listed === true &&
          org.allowInPublicDirectory !== false &&
          isValidOrganizationSlug(String(org.slug || ''))
      )
      .filter((org) => {
        if (!orgType || !ORGANIZATION_TYPES.includes(orgType)) return true;
        const effectiveType = org.storeId ? 'store' : String(org.type || 'organizer').toLowerCase();
        return effectiveType === orgType;
      })
      .filter((org) => !zoneNorm || normalizeSearchText(org.zoneCode) === zoneNorm)
      .filter((org) => {
        if (!qNorm) return true;
        const effectiveType = org.storeId ? 'store' : String(org.type || 'organizer').toLowerCase();
        const hay = normalizeSearchText(
          [
            org.name,
            org.nameLower,
            org.city,
            org.country,
            org.zoneCode,
            org.slug,
            org.description,
            effectiveType,
            ORG_TYPE_SEARCH_ALIASES[effectiveType] || '',
          ].join(' ')
        );
        return hay.includes(qNorm);
      })
      .sort((a, b) =>
        String(a.name || '').localeCompare(String(b.name || ''), 'es', { sensitivity: 'base' })
      )
      .slice(0, safeLimit)
      .map((org) => toPublicOrganizationView(org));
  }

  async function materializeInvitationsForUser({ uid, email, emailVerified = false, displayName = '' } = {}) {
    const db = getDb();
    const norm = normalizeEmail(email);
    if (!uid || !emailVerified || !isValidEmail(norm)) return 0;

    const invSnap = await db
      .collection(INVITATIONS_COLLECTION)
      .where('email', '==', norm)
      .where('status', '==', 'pending')
      .get();

    if (invSnap.empty) return 0;
    const now = new Date().toISOString();
    let count = 0;

    for (const doc of invSnap.docs) {
      const inv = doc.data() || {};
      const orgId = String(inv.organizationId || '').trim();
      if (!orgId) continue;
      const memRef = db.collection(MEMBERSHIPS_COLLECTION).doc(membershipDocId(orgId, uid));
      const existingMem = await memRef.get();
      if (!existingMem.exists || existingMem.data()?.status !== 'active') {
        await memRef.set(
          {
            schemaVersion: 1,
            organizationId: orgId,
            uid: String(uid),
            email: norm,
            displayName: String(displayName || inv.displayName || '').trim().slice(0, 100),
            role: WORKSPACE_ROLES.includes(String(inv.role)) ? String(inv.role) : 'viewer',
            status: 'active',
            invitedBy: String(inv.invitedBy || '').slice(0, 160),
            createdAt: existingMem.exists ? existingMem.data()?.createdAt || now : now,
            updatedAt: now,
          },
          { merge: true }
        );
      }
      await doc.ref.delete();
      count += 1;
    }
    return count;
  }

  async function listOrganizationsForUser({ uid, email = '', emailVerified = false, displayName = '' } = {}) {
    assertConnected();
    const db = getDb();
    const targetUid = String(uid || '').trim();
    if (!targetUid) return [];

    if (email && emailVerified) {
      await materializeInvitationsForUser({ uid: targetUid, email, emailVerified, displayName });
    }

    const memSnap = await db
      .collection(MEMBERSHIPS_COLLECTION)
      .where('uid', '==', targetUid)
      .where('status', '==', 'active')
      .get();

    const defaultOrgId = defaultOrgIdForUser(targetUid);
    const roleByOrg = new Map();
    roleByOrg.set(defaultOrgId, 'owner');
    for (const doc of memSnap.docs) {
      const data = doc.data() || {};
      const orgId = String(data.organizationId || '').trim();
      if (!orgId) continue;
      roleByOrg.set(orgId, data.role || 'viewer');
    }

    const orgEntries = await Promise.all(
      Array.from(roleByOrg.entries()).map(async ([orgId, role]) => {
        const snap = await getOrgDocRef(orgId).get();
        const orgData = snap.exists ? snap.data() || {} : {};
        const isOwn = orgId === defaultOrgId || orgData.ownerUid === targetUid;
        return {
          organizationId: orgId,
          name: orgData.name || orgData.ownerName || (isOwn ? displayName || email || 'Mi tienda' : 'Organización compartida'),
          type: orgData.type || 'store',
          zoneCode: orgData.zoneCode || '',
          ownerUid: orgData.ownerUid || (isOwn ? targetUid : ''),
          ownerEmail: orgData.ownerEmail || (isOwn ? normalizeEmail(email) : ''),
          ownerName: orgData.ownerName || orgData.name || (isOwn ? displayName || email || 'Mi tienda' : 'Organización compartida'),
          role: isOwn ? 'owner' : role,
          isOwn,
        };
      })
    );

    orgEntries.sort((a, b) => {
      if (a.isOwn && !b.isOwn) return -1;
      if (!a.isOwn && b.isOwn) return 1;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

    return orgEntries;
  }

  async function getOrganizationAccess({
    organizationId,
    uid,
    email = '',
    emailVerified = false,
    displayName = '',
  } = {}) {
    assertConnected();
    const db = getDb();
    const orgId = String(organizationId || '').trim();
    const targetUid = String(uid || '').trim();
    if (!orgId || !targetUid) return null;

    if (orgId === defaultOrgIdForUser(targetUid)) {
      return { organizationId: orgId, role: 'owner', isOwn: true, ownerUid: targetUid };
    }

    const orgSnap = await getOrgDocRef(orgId).get();
    const orgData = orgSnap.exists ? orgSnap.data() || {} : null;
    if (orgData && orgData.ownerUid === targetUid) {
      return { organizationId: orgId, role: 'owner', isOwn: true, ownerUid: targetUid };
    }

    const memRef = db.collection(MEMBERSHIPS_COLLECTION).doc(membershipDocId(orgId, targetUid));
    const memSnap = await memRef.get();
    if (memSnap.exists) {
      const mData = memSnap.data() || {};
      if (mData.status === 'active') {
        const role = mData.role || 'viewer';
        return {
          organizationId: orgId,
          role,
          isOwn: role === 'owner',
          ownerUid: orgData?.ownerUid || '',
          memberId: memSnap.id,
        };
      }
    }

    const norm = normalizeEmail(email);
    if (emailVerified && isValidEmail(norm)) {
      const invRef = db.collection(INVITATIONS_COLLECTION).doc(invitationDocId(orgId, norm));
      const invSnap = await invRef.get();
      if (invSnap.exists) {
        const inv = invSnap.data() || {};
        if (inv.status !== 'revoked') {
          const now = new Date().toISOString();
          const role = WORKSPACE_ROLES.includes(String(inv.role)) ? String(inv.role) : 'viewer';
          await memRef.set(
            {
              schemaVersion: 1,
              organizationId: orgId,
              uid: targetUid,
              email: norm,
              displayName: String(displayName || inv.displayName || '').trim().slice(0, 100),
              role,
              status: 'active',
              invitedBy: String(inv.invitedBy || '').slice(0, 160),
              createdAt: now,
              updatedAt: now,
            },
            { merge: true }
          );
          await invRef.delete();
          return {
            organizationId: orgId,
            role,
            isOwn: role === 'owner',
            ownerUid: orgData?.ownerUid || '',
            memberId: memRef.id,
          };
        }
      }
    }

    return null;
  }

  async function listOrganizationMembers(organizationId) {
    assertConnected();
    const db = getDb();
    const orgId = String(organizationId || '').trim();
    if (!orgId) return [];

    const [orgSnap, memSnap, invSnap] = await Promise.all([
      getOrgDocRef(orgId).get(),
      db.collection(MEMBERSHIPS_COLLECTION).where('organizationId', '==', orgId).get(),
      db.collection(INVITATIONS_COLLECTION).where('organizationId', '==', orgId).get(),
    ]);

    const ownerUid = orgSnap.exists ? String(orgSnap.data()?.ownerUid || '') : '';
    const items = [];
    const seenEmails = new Set();

    for (const doc of memSnap.docs) {
      const data = doc.data() || {};
      if (data.status && data.status !== 'active') continue;
      if (data.role === 'owner' && ownerUid && data.uid === ownerUid) continue;
      const email = normalizeEmail(data.email || '');
      if (email) seenEmails.add(email);
      items.push({ ...normalizeDoc(doc.id, data), kind: 'member' });
    }

    for (const doc of invSnap.docs) {
      const data = doc.data() || {};
      if (data.status && data.status !== 'pending') continue;
      const email = normalizeEmail(data.email || '');
      if (email && seenEmails.has(email)) continue;
      items.push({ ...normalizeDoc(doc.id, data), kind: 'invitation' });
    }

    return items.sort((a, b) => String(a.email || '').localeCompare(String(b.email || '')));
  }

  async function addOrganizationMember(
    organizationId,
    { email, role = 'viewer', displayName = '', invitedBy = '', ownerUid = '', ownerMeta = {} } = {}
  ) {
    assertConnected();
    const db = getDb();
    const orgId = String(organizationId || '').trim();
    const norm = normalizeEmail(email);
    if (!orgId) throw new Error('organizationId requerido');
    if (!isValidEmail(norm)) throw new Error('Email de Google inválido');
    const requestedRole = role === undefined || role === null || role === '' ? 'viewer' : String(role);
    if (!WORKSPACE_ROLES.includes(requestedRole)) throw new Error('Rol inválido');

    if (ownerUid && orgId === defaultOrgIdForUser(ownerUid)) {
      await ensureDefaultOrganization(ownerUid, ownerMeta);
    }

    const now = new Date().toISOString();

    // If an active membership already exists for this email in the org, update its role directly.
    const existingMemSnap = await db
      .collection(MEMBERSHIPS_COLLECTION)
      .where('organizationId', '==', orgId)
      .get();
    const matchingMem = existingMemSnap.docs.find(
      (doc) => normalizeEmail(doc.data()?.email || '') === norm && doc.data()?.status === 'active'
    );
    if (matchingMem) {
      const patch = {
        role: requestedRole,
        ...(displayName ? { displayName: String(displayName).trim().slice(0, 100) } : {}),
        updatedAt: now,
      };
      await matchingMem.ref.set(patch, { merge: true });
      return { ...normalizeDoc(matchingMem.id, { ...matchingMem.data(), ...patch }), kind: 'member' };
    }

    const docId = invitationDocId(orgId, norm);
    const record = {
      schemaVersion: 1,
      organizationId: orgId,
      email: norm,
      displayName: String(displayName || '').trim().slice(0, 100),
      role: requestedRole,
      status: 'pending',
      invitedBy: String(invitedBy || '').trim().slice(0, 160),
      createdAt: now,
      updatedAt: now,
    };
    await db.collection(INVITATIONS_COLLECTION).doc(docId).set(record, { merge: true });
    return { ...normalizeDoc(docId, record), kind: 'invitation' };
  }

  async function resolveMemberOrInvitationRef(organizationId, memberId) {
    const db = getDb();
    const orgId = String(organizationId || '').trim();
    const rawId = String(memberId || '').trim();
    if (!orgId || !rawId) return null;

    const memRef = db.collection(MEMBERSHIPS_COLLECTION).doc(rawId);
    const memSnap = await memRef.get();
    if (memSnap.exists && String(memSnap.data()?.organizationId || '') === orgId) {
      return { ref: memRef, snap: memSnap, kind: 'member' };
    }

    const invRef = db.collection(INVITATIONS_COLLECTION).doc(rawId);
    const invSnap = await invRef.get();
    if (invSnap.exists && String(invSnap.data()?.organizationId || '') === orgId) {
      return { ref: invRef, snap: invSnap, kind: 'invitation' };
    }

    // Legacy compatibility: allow passing bare emailDocId for invitations in this org.
    const prefixedInvId = rawId.includes('@')
      ? invitationDocId(orgId, rawId)
      : `${orgId}_${rawId}`;
    if (prefixedInvId !== rawId) {
      const altInvRef = db.collection(INVITATIONS_COLLECTION).doc(prefixedInvId);
      const altInvSnap = await altInvRef.get();
      if (altInvSnap.exists && String(altInvSnap.data()?.organizationId || '') === orgId) {
        return { ref: altInvRef, snap: altInvSnap, kind: 'invitation' };
      }
    }

    // Also allow removing by emailDocId if already materialized.
    if (rawId.includes('@')) {
      const norm = normalizeEmail(rawId);
      const allMems = await db
        .collection(MEMBERSHIPS_COLLECTION)
        .where('organizationId', '==', orgId)
        .get();
      const match = allMems.docs.find((d) => normalizeEmail(d.data()?.email || '') === norm);
      if (match) return { ref: match.ref, snap: match, kind: 'member' };
    } else if (!rawId.startsWith(`${orgId}_`)) {
      const targetEmailId = rawId;
      const allMems = await db
        .collection(MEMBERSHIPS_COLLECTION)
        .where('organizationId', '==', orgId)
        .get();
      const match = allMems.docs.find(
        (d) => d.data()?.email && emailToDocId(d.data().email) === targetEmailId
      );
      if (match) return { ref: match.ref, snap: match, kind: 'member' };
    }

    return null;
  }

  async function updateOrganizationMemberRole(organizationId, memberId, role) {
    assertConnected();
    if (!WORKSPACE_ROLES.includes(String(role))) throw new Error('Rol inválido');
    const found = await resolveMemberOrInvitationRef(organizationId, memberId);
    if (!found) return null;
    const patch = { role: String(role), updatedAt: new Date().toISOString() };
    await found.ref.set(patch, { merge: true });
    return { ...normalizeDoc(found.snap.id, { ...found.snap.data(), ...patch }), kind: found.kind };
  }

  async function removeOrganizationMember(organizationId, memberId) {
    assertConnected();
    const found = await resolveMemberOrInvitationRef(organizationId, memberId);
    if (!found) return false;
    await found.ref.delete();
    return true;
  }

    return {
    getOrgDocRef,
    getOrganization,
    ensureDefaultOrganization,
    createOrganization,
    updateOrganizationProfile,
    checkOrganizationSlugAvailability,
    suggestUniqueOrganizationSlug,
    syncOrgSnapshotToTournaments,
    resolveListedOrganizationBySlug,
    getPublicOrganizationBySlug,
    searchPublicOrganizations,
    materializeInvitationsForUser,
    listOrganizationsForUser,
    getOrganizationAccess,
    listOrganizationMembers,
    addOrganizationMember,
    updateOrganizationMemberRole,
    removeOrganizationMember,
  };
}
