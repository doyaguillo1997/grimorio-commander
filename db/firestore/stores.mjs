import crypto from 'node:crypto';
import {
  SOCIAL_PLATFORMS,
  computeVerificationProgressPct,
  deliverDomainVerificationEmail,
  deliverSmsVerificationCode,
  generateNumericOtpCode,
  generateSocialDmCode,
  hashVerificationCode,
  normalizePhoneNumber,
  normalizeSocialHandle,
  normalizeStoreAddress,
  validateDomainEmailMatch,
} from '../../lib/store-verification.mjs';
import {
  isEmailLikeName,
  isValidOrganizationSlug,
  normalizeOrganizationSlug,
} from '../../lib/tournament-privacy.mjs';
import {
  ORGANIZATION_SLUGS_COLLECTION,
  ORGANIZATIONS_COLLECTION,
  STORES_COLLECTION,
  STORE_VERIFICATION_REQUESTS_COLLECTION,
  defaultOrgIdForUser,
  defaultStoreIdForOrg,
  normalizeDoc,
} from './collections.mjs';

const PHONE_CODE_TTL_MS = 15 * 60 * 1000;
const DOMAIN_CODE_TTL_MS = 30 * 60 * 1000;
const SOCIAL_CODE_TTL_MS = 72 * 60 * 60 * 1000;
const MAX_CODE_ATTEMPTS = 5;

function makeHttpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function isMissingIndexError(err) {
  return err?.code === 9 || /FAILED_PRECONDITION|requires an index/i.test(String(err?.message || ''));
}

function sanitizeRequestForClient(doc) {
  if (!doc) return null;
  const copy = { ...doc };
  delete copy.codeHash;
  return copy;
}

function sanitizeHttpsOptionalUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.toString().slice(0, 400);
  } catch {
    throw makeHttpError(400, 'La URL de la ficha de Google Maps no es válida.');
  }
}

export function createStoresRepo({
  getDb,
  assertConnected,
  ensureDefaultOrganization,
  getOrganization,
  syncOrgSnapshotToTournaments,
  setUserStoreLink,
}) {
  function getStoreRef(storeId) {
    return getDb().collection(STORES_COLLECTION).doc(String(storeId));
  }

  function getOrgRef(orgId) {
    return getDb().collection(ORGANIZATIONS_COLLECTION).doc(String(orgId));
  }

  function getVerificationRef(requestId) {
    return getDb().collection(STORE_VERIFICATION_REQUESTS_COLLECTION).doc(String(requestId));
  }

  async function reserveUniqueSlugForOrg(db, orgId, baseName, now) {
    let base = normalizeOrganizationSlug(baseName);
    if (!isValidOrganizationSlug(base)) {
      base = normalizeOrganizationSlug(`tienda-${base || 'topcut'}`);
    }
    if (!isValidOrganizationSlug(base)) {
      base = `tienda-${crypto.randomInt(10000, 99999)}`;
    }

    const candidates = [base];
    for (let i = 2; i <= 25; i += 1) {
      candidates.push(`${base.slice(0, 58)}-${i}`);
    }
    candidates.push(`tienda-${crypto.randomInt(100000, 999999)}`);

    for (const candidate of candidates) {
      if (!isValidOrganizationSlug(candidate)) continue;
      const slugRef = db.collection(ORGANIZATION_SLUGS_COLLECTION).doc(candidate);
      const snap = await slugRef.get();
      if (!snap.exists || String(snap.data()?.organizationId || '') === orgId) {
        await slugRef.set(
          { schemaVersion: 1, slug: candidate, organizationId: orgId, updatedAt: now },
          { merge: true }
        );
        return candidate;
      }
    }
    throw makeHttpError(409, 'No se pudo generar un identificador público único para la tienda.');
  }

  async function getStoreById(storeId) {
    assertConnected();
    if (!storeId) return null;
    const snap = await getStoreRef(storeId).get();
    if (!snap.exists) return null;
    return normalizeDoc(snap.id, snap.data());
  }

  async function getStoreByOrganizationId(organizationId) {
    assertConnected();
    const orgId = String(organizationId || '').trim();
    if (!orgId) return null;
    const org = await getOrganization(orgId);
    const candidateId = org?.storeId || defaultStoreIdForOrg(orgId);
    const store = await getStoreById(candidateId);
    if (!store) return null;
    if (String(store.organizationId || '') !== orgId) return null;
    return store;
  }

  async function requireActivatedStore(organizationId) {
    const store = await getStoreByOrganizationId(organizationId);
    if (!store) {
      throw makeHttpError(404, 'Primero debes activar tu perfil de tienda (Nivel 0).');
    }
    return store;
  }

  async function activateStoreForOrganization({
    organizationId,
    ownerUid,
    ownerMeta = {},
    name,
    address,
  } = {}) {
    assertConnected();
    const db = getDb();
    const orgId = String(organizationId || '').trim();
    const cleanOwner = String(ownerUid || '').trim();
    if (!orgId || !cleanOwner) throw makeHttpError(400, 'Datos de organización o usuario inválidos.');

    const cleanName = String(name ?? '').trim().slice(0, 120);
    if (!cleanName || isEmailLikeName(cleanName)) {
      throw makeHttpError(400, 'El nombre de la tienda es obligatorio y no puede ser un correo electrónico.');
    }
    const cleanAddress = normalizeStoreAddress(address, { strict: true });

    let existingOrg = null;
    if (orgId === defaultOrgIdForUser(cleanOwner)) {
      existingOrg = await ensureDefaultOrganization(cleanOwner, ownerMeta);
    } else {
      existingOrg = await getOrganization(orgId);
    }
    if (!existingOrg) {
      throw makeHttpError(404, 'Organización no encontrada.');
    }

    const now = new Date().toISOString();
    const storeId = existingOrg.storeId || defaultStoreIdForOrg(orgId);
    const existingStore = await getStoreById(storeId);
    const resolvedSlug =
      existingOrg.slug && isValidOrganizationSlug(String(existingOrg.slug))
        ? String(existingOrg.slug)
        : await reserveUniqueSlugForOrg(db, orgId, cleanName, now);

    const storeDoc = {
      schemaVersion: 1,
      organizationId: orgId,
      ownerUid: existingOrg.ownerUid || cleanOwner,
      name: cleanName,
      address: cleanAddress,
      members: {
        ...(existingStore?.members && typeof existingStore.members === 'object'
          ? existingStore.members
          : {}),
        [existingOrg.ownerUid || cleanOwner]: {
          role: 'owner',
          addedAt: existingStore?.members?.[existingOrg.ownerUid || cleanOwner]?.addedAt || now,
        },
      },
      subscriptionTier: existingStore?.subscriptionTier || 'pro',
      isBetaFreeAccess: existingStore ? existingStore.isBetaFreeAccess !== false : true,
      verificationLevel: existingStore?.verificationLevel || 'unverified',
      verificationStatus: existingStore?.verificationStatus || 'none',
      verificationMethod: existingStore?.verificationMethod || null,
      verificationRejectionReason: existingStore?.verificationRejectionReason || '',
      allowInPublicDirectory:
        typeof existingStore?.allowInPublicDirectory === 'boolean'
          ? existingStore.allowInPublicDirectory
          : true,
      createdAt: existingStore?.createdAt || now,
      updatedAt: now,
    };

    const resolvedZone = existingOrg.zoneCode || cleanAddress.postalCode || '';
    const orgPatch = {
      type: 'store',
      storeId,
      name: cleanName,
      nameLower: cleanName.toLowerCase(),
      slug: resolvedSlug,
      city: cleanAddress.city,
      country: cleanAddress.country,
      zoneCode: resolvedZone,
      listed: true,
      allowInPublicDirectory: storeDoc.allowInPublicDirectory,
      verificationLevel: storeDoc.verificationLevel,
      billing: {
        ...(existingOrg.billing && typeof existingOrg.billing === 'object' ? existingOrg.billing : {}),
        planTier: storeDoc.subscriptionTier,
        subscriptionTier: storeDoc.subscriptionTier,
        isBetaFreeAccess: storeDoc.isBetaFreeAccess,
        status: 'active',
      },
      updatedAt: now,
    };

    await getStoreRef(storeId).set(storeDoc, { merge: true });
    await getOrgRef(orgId).set(orgPatch, { merge: true });
    if (typeof setUserStoreLink === 'function') {
      await setUserStoreLink(existingOrg.ownerUid || cleanOwner, {
        storeId,
        storeRole: 'owner',
      });
    }
    if (typeof syncOrgSnapshotToTournaments === 'function') {
      await syncOrgSnapshotToTournaments(orgId, {
        organizationSlug: resolvedSlug,
        organizationName: cleanName,
        organizationListed: storeDoc.allowInPublicDirectory !== false,
        zoneCode: resolvedZone,
      });
    }

    const storedStore = normalizeDoc(storeId, storeDoc);
    const storedOrg = normalizeDoc(orgId, { ...existingOrg, ...orgPatch });
    return {
      store: storedStore,
      organization: storedOrg,
      progressPct: computeVerificationProgressPct(storedStore),
    };
  }

  async function updateStoreProfile({
    organizationId,
    name,
    address,
    allowInPublicDirectory,
  } = {}) {
    assertConnected();
    const orgId = String(organizationId || '').trim();
    const existingStore = await requireActivatedStore(orgId);
    const existingOrg = await getOrganization(orgId);
    const now = new Date().toISOString();

    const storePatch = { updatedAt: now };
    const orgPatch = { updatedAt: now };

    if (name !== undefined) {
      const cleanName = String(name ?? '').trim().slice(0, 120);
      if (!cleanName || isEmailLikeName(cleanName)) {
        throw makeHttpError(400, 'El nombre de la tienda no puede estar vacío ni contener @.');
      }
      storePatch.name = cleanName;
      orgPatch.name = cleanName;
      orgPatch.nameLower = cleanName.toLowerCase();
    }

    if (address !== undefined) {
      const cleanAddress = normalizeStoreAddress(address, { strict: true });
      storePatch.address = cleanAddress;
      orgPatch.city = cleanAddress.city;
      orgPatch.country = cleanAddress.country;
      if (!existingOrg?.zoneCode && cleanAddress.postalCode) {
        orgPatch.zoneCode = cleanAddress.postalCode;
      }
    }

    const effectiveName = String(orgPatch.name || existingOrg?.name || existingStore.name || '').trim();
    if (effectiveName && !isEmailLikeName(effectiveName)) {
      orgPatch.nameLower = effectiveName.toLowerCase();
    }

    let resolvedSlug = existingOrg?.slug ? String(existingOrg.slug) : '';
    if (allowInPublicDirectory !== undefined) {
      if (typeof allowInPublicDirectory !== 'boolean') {
        throw makeHttpError(400, 'allowInPublicDirectory debe ser booleano.');
      }
      storePatch.allowInPublicDirectory = allowInPublicDirectory;
      orgPatch.allowInPublicDirectory = allowInPublicDirectory;
      orgPatch.listed = allowInPublicDirectory;

      if (allowInPublicDirectory === true) {
        const db = getDb();
        if (resolvedSlug && isValidOrganizationSlug(resolvedSlug)) {
          const slugRef = db.collection(ORGANIZATION_SLUGS_COLLECTION).doc(resolvedSlug);
          const slugSnap = await slugRef.get();
          if (!slugSnap.exists) {
            await slugRef.set(
              { schemaVersion: 1, slug: resolvedSlug, organizationId: orgId, updatedAt: now },
              { merge: true }
            );
          }
        } else {
          resolvedSlug = await reserveUniqueSlugForOrg(
            db,
            orgId,
            effectiveName || 'tienda',
            now
          );
          orgPatch.slug = resolvedSlug;
        }
      }
    }

    await getStoreRef(existingStore.id).set(storePatch, { merge: true });
    await getOrgRef(orgId).set(orgPatch, { merge: true });

    if (typeof syncOrgSnapshotToTournaments === 'function' && existingOrg) {
      const nextListed =
        allowInPublicDirectory !== undefined
          ? allowInPublicDirectory
          : Boolean(existingOrg.listed && existingOrg.allowInPublicDirectory !== false);
      await syncOrgSnapshotToTournaments(orgId, {
        organizationSlug: resolvedSlug || existingOrg.slug || '',
        organizationName: orgPatch.name || existingOrg.name || '',
        organizationListed: nextListed,
        zoneCode: orgPatch.zoneCode || existingOrg.zoneCode || '',
      });
    }

    return normalizeDoc(existingStore.id, { ...existingStore, ...storePatch });
  }

  async function getLatestVerificationRequestForStore(storeId) {
    assertConnected();
    if (!storeId) return null;
    const col = getDb().collection(STORE_VERIFICATION_REQUESTS_COLLECTION);
    let snap;
    try {
      snap = await col
        .where('storeId', '==', String(storeId))
        .orderBy('createdAt', 'desc')
        .limit(10)
        .get();
    } catch (err) {
      if (!isMissingIndexError(err)) throw err;
      snap = await col.where('storeId', '==', String(storeId)).get();
    }
    const items = snap.docs
      .map((d) => normalizeDoc(d.id, d.data()))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return items.length > 0 ? sanitizeRequestForClient(items[0]) : null;
  }

  async function requestGooglePhoneVerification({
    organizationId,
    ownerUid,
    phone,
    googleMapsUrl = '',
    env = process.env,
    fetchImpl,
  } = {}) {
    assertConnected();
    const store = await requireActivatedStore(organizationId);
    const cleanPhone = normalizePhoneNumber(phone);
    const cleanMapsUrl = sanitizeHttpsOptionalUrl(googleMapsUrl);
    const code = generateNumericOtpCode();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + PHONE_CODE_TTL_MS).toISOString();

    const delivery = await deliverSmsVerificationCode({
      phone: cleanPhone,
      code,
      storeName: store.name,
      env,
      fetchImpl,
    });

    const reqRef = getDb().collection(STORE_VERIFICATION_REQUESTS_COLLECTION).doc();
    const reqDoc = {
      schemaVersion: 1,
      storeId: store.id,
      organizationId: store.organizationId,
      ownerUid: String(ownerUid || store.ownerUid || ''),
      storeName: store.name || '',
      storeAddress: store.address?.formattedAddress || '',
      method: 'google_phone',
      status: delivery.delivered ? 'code_sent' : 'pending_review',
      payload: {
        phone: cleanPhone,
        googleMapsUrl: cleanMapsUrl,
      },
      codeHash: hashVerificationCode(code),
      attempts: 0,
      deliveryProvider: delivery.provider,
      expiresAt,
      reviewedBy: null,
      reviewedAt: null,
      rejectionReason: '',
      createdAt: now,
      updatedAt: now,
    };

    await reqRef.set(reqDoc);
    await getStoreRef(store.id).set(
      {
        verificationStatus: 'pending_review',
        verificationMethod: 'google_phone',
        verificationRejectionReason: '',
        updatedAt: now,
      },
      { merge: true }
    );

    return {
      request: sanitizeRequestForClient(normalizeDoc(reqRef.id, reqDoc)),
      delivery,
      ...(env?.ALLOW_SIMULATED_VERIFICATION_CODES === 'true' ? { simulatedCode: code } : {}),
    };
  }

  async function requestDomainEmailVerification({
    organizationId,
    ownerUid,
    websiteUrl,
    email,
    env = process.env,
    fetchImpl,
  } = {}) {
    assertConnected();
    const store = await requireActivatedStore(organizationId);
    const validated = validateDomainEmailMatch(websiteUrl, email);
    const code = generateNumericOtpCode();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + DOMAIN_CODE_TTL_MS).toISOString();

    const delivery = await deliverDomainVerificationEmail({
      email: validated.email,
      code,
      storeName: store.name,
      env,
      fetchImpl,
    });

    const reqRef = getDb().collection(STORE_VERIFICATION_REQUESTS_COLLECTION).doc();
    const reqDoc = {
      schemaVersion: 1,
      storeId: store.id,
      organizationId: store.organizationId,
      ownerUid: String(ownerUid || store.ownerUid || ''),
      storeName: store.name || '',
      storeAddress: store.address?.formattedAddress || '',
      method: 'domain_email',
      status: delivery.delivered ? 'code_sent' : 'pending_review',
      payload: {
        websiteUrl: validated.websiteUrl,
        email: validated.email,
        domain: validated.domain,
      },
      codeHash: hashVerificationCode(code),
      attempts: 0,
      deliveryProvider: delivery.provider,
      expiresAt,
      reviewedBy: null,
      reviewedAt: null,
      rejectionReason: '',
      createdAt: now,
      updatedAt: now,
    };

    await reqRef.set(reqDoc);
    await getStoreRef(store.id).set(
      {
        verificationStatus: 'pending_review',
        verificationMethod: 'domain_email',
        verificationRejectionReason: '',
        updatedAt: now,
      },
      { merge: true }
    );

    return {
      request: sanitizeRequestForClient(normalizeDoc(reqRef.id, reqDoc)),
      delivery,
      ...(env?.ALLOW_SIMULATED_VERIFICATION_CODES === 'true' ? { simulatedCode: code } : {}),
    };
  }

  async function confirmVerificationCode({
    organizationId,
    requestId,
    code,
    expectedMethod,
  } = {}) {
    assertConnected();
    const store = await requireActivatedStore(organizationId);
    const reqId = String(requestId || '').trim();
    if (!reqId) throw makeHttpError(400, 'requestId obligatorio.');

    const reqRef = getVerificationRef(reqId);
    const snap = await reqRef.get();
    if (!snap.exists) throw makeHttpError(404, 'Solicitud de verificación no encontrada.');
    const reqDoc = normalizeDoc(snap.id, snap.data());

    if (String(reqDoc.storeId || '') !== store.id || reqDoc.method !== expectedMethod) {
      throw makeHttpError(404, 'Solicitud de verificación no encontrada.');
    }
    if (!['code_sent', 'pending_review'].includes(String(reqDoc.status || ''))) {
      throw makeHttpError(400, 'Esta solicitud ya no admite confirmación por código.');
    }
    if (reqDoc.expiresAt && Date.now() > Date.parse(reqDoc.expiresAt)) {
      await reqRef.set({ status: 'expired', updatedAt: new Date().toISOString() }, { merge: true });
      throw makeHttpError(400, 'El código ha caducado. Solicita uno nuevo.');
    }
    const attempts = Number(reqDoc.attempts) || 0;
    if (attempts >= MAX_CODE_ATTEMPTS) {
      throw makeHttpError(429, 'Demasiados intentos fallidos. Solicita un código nuevo.');
    }

    const submittedHash = hashVerificationCode(code);
    if (!submittedHash || submittedHash !== reqDoc.codeHash) {
      await reqRef.set(
        { attempts: attempts + 1, updatedAt: new Date().toISOString() },
        { merge: true }
      );
      throw makeHttpError(400, 'Código de verificación incorrecto.');
    }

    const now = new Date().toISOString();
    const reqPatch = {
      status: 'approved',
      reviewedBy: `auto:${expectedMethod}`,
      reviewedAt: now,
      rejectionReason: '',
      updatedAt: now,
    };
    const storePatch = {
      verificationLevel: 'owner_verified',
      verificationStatus: 'approved',
      verificationMethod: expectedMethod,
      verificationRejectionReason: '',
      updatedAt: now,
    };

    await reqRef.set(reqPatch, { merge: true });
    await getStoreRef(store.id).set(storePatch, { merge: true });
    await getOrgRef(store.organizationId).set(
      { verificationLevel: 'owner_verified', updatedAt: now },
      { merge: true }
    );

    const updatedStore = normalizeDoc(store.id, { ...store, ...storePatch });
    return {
      store: updatedStore,
      request: sanitizeRequestForClient({ ...reqDoc, ...reqPatch }),
      progressPct: computeVerificationProgressPct(updatedStore),
    };
  }

  async function startSocialDmVerification({
    organizationId,
    ownerUid,
    platform = 'instagram',
    handle = '',
  } = {}) {
    assertConnected();
    const store = await requireActivatedStore(organizationId);
    const cleanPlatform = String(platform || 'instagram').trim().toLowerCase();
    if (!SOCIAL_PLATFORMS.includes(cleanPlatform)) {
      throw makeHttpError(400, `Plataforma inválida. Valores permitidos: ${SOCIAL_PLATFORMS.join(', ')}`);
    }
    const cleanHandle = String(handle || '').trim() ? normalizeSocialHandle(handle) : '';
    const verificationCode = generateSocialDmCode();
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + SOCIAL_CODE_TTL_MS).toISOString();

    const reqRef = getDb().collection(STORE_VERIFICATION_REQUESTS_COLLECTION).doc();
    const reqDoc = {
      schemaVersion: 1,
      storeId: store.id,
      organizationId: store.organizationId,
      ownerUid: String(ownerUid || store.ownerUid || ''),
      storeName: store.name || '',
      storeAddress: store.address?.formattedAddress || '',
      method: 'social_dm',
      status: 'code_generated',
      verificationCode,
      payload: {
        platform: cleanPlatform,
        handle: cleanHandle,
      },
      expiresAt,
      reviewedBy: null,
      reviewedAt: null,
      rejectionReason: '',
      createdAt: now,
      updatedAt: now,
    };

    await reqRef.set(reqDoc);
    return {
      request: sanitizeRequestForClient(normalizeDoc(reqRef.id, reqDoc)),
    };
  }

  async function submitSocialDmVerification({
    organizationId,
    requestId,
    platform,
    handle,
  } = {}) {
    assertConnected();
    const store = await requireActivatedStore(organizationId);
    const reqId = String(requestId || '').trim();
    if (!reqId) throw makeHttpError(400, 'requestId obligatorio.');

    const cleanPlatform = String(platform || 'instagram').trim().toLowerCase();
    if (!SOCIAL_PLATFORMS.includes(cleanPlatform)) {
      throw makeHttpError(400, `Plataforma inválida. Valores permitidos: ${SOCIAL_PLATFORMS.join(', ')}`);
    }
    const cleanHandle = normalizeSocialHandle(handle);

    const reqRef = getVerificationRef(reqId);
    const snap = await reqRef.get();
    if (!snap.exists) throw makeHttpError(404, 'Solicitud de verificación no encontrada.');
    const reqDoc = normalizeDoc(snap.id, snap.data());

    if (String(reqDoc.storeId || '') !== store.id || reqDoc.method !== 'social_dm') {
      throw makeHttpError(404, 'Solicitud de verificación no encontrada.');
    }
    if (!['code_generated', 'pending_review'].includes(String(reqDoc.status || ''))) {
      throw makeHttpError(400, 'Esta solicitud ya fue resuelta.');
    }
    if (reqDoc.expiresAt && Date.now() > Date.parse(reqDoc.expiresAt)) {
      await reqRef.set({ status: 'expired', updatedAt: new Date().toISOString() }, { merge: true });
      throw makeHttpError(400, 'El código ha caducado. Genera uno nuevo.');
    }

    const now = new Date().toISOString();
    const reqPatch = {
      status: 'pending_review',
      payload: {
        platform: cleanPlatform,
        handle: cleanHandle,
      },
      submittedAt: now,
      updatedAt: now,
    };
    const storePatch = {
      verificationStatus: 'pending_review',
      verificationMethod: 'social_dm',
      verificationRejectionReason: '',
      updatedAt: now,
    };

    await reqRef.set(reqPatch, { merge: true });
    await getStoreRef(store.id).set(storePatch, { merge: true });

    const updatedStore = normalizeDoc(store.id, { ...store, ...storePatch });
    return {
      store: updatedStore,
      request: sanitizeRequestForClient({ ...reqDoc, ...reqPatch }),
      progressPct: computeVerificationProgressPct(updatedStore),
    };
  }

  async function listStoreVerificationRequests({ status = 'all', limit = 100 } = {}) {
    assertConnected();
    const col = getDb().collection(STORE_VERIFICATION_REQUESTS_COLLECTION);
    const safeLimit = Number.isFinite(Number(limit))
      ? Math.min(200, Math.max(1, Math.trunc(Number(limit))))
      : 100;
    const filterStatus = String(status || 'all').trim().toLowerCase();

    let snap;
    try {
      if (filterStatus && filterStatus !== 'all') {
        snap = await col
          .where('status', '==', filterStatus)
          .orderBy('createdAt', 'desc')
          .limit(safeLimit)
          .get();
      } else {
        snap = await col.orderBy('createdAt', 'desc').limit(safeLimit).get();
      }
    } catch (err) {
      if (!isMissingIndexError(err)) throw err;
      snap = filterStatus && filterStatus !== 'all'
        ? await col.where('status', '==', filterStatus).get()
        : await col.get();
    }

    return snap.docs
      .map((d) => sanitizeRequestForClient(normalizeDoc(d.id, d.data())))
      .filter((r) => !filterStatus || filterStatus === 'all' || r.status === filterStatus)
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .slice(0, safeLimit);
  }

  async function decideStoreVerificationRequest(
    requestId,
    { decision, reason = '', actorEmail = '' } = {}
  ) {
    assertConnected();
    const reqId = String(requestId || '').trim();
    const cleanDecision = String(decision || '').trim().toLowerCase();
    if (!['approve', 'reject'].includes(cleanDecision)) {
      throw makeHttpError(400, 'Decisión inválida. Usa "approve" o "reject".');
    }

    const reqRef = getVerificationRef(reqId);
    const snap = await reqRef.get();
    if (!snap.exists) throw makeHttpError(404, 'Solicitud de verificación no encontrada.');
    const reqDoc = normalizeDoc(snap.id, snap.data());

    const store = await getStoreById(reqDoc.storeId);
    if (!store) throw makeHttpError(404, 'Tienda asociada no encontrada.');

    const now = new Date().toISOString();
    const isApprove = cleanDecision === 'approve';
    const rejectionReason = isApprove ? '' : String(reason || '').trim().slice(0, 300);

    const reqPatch = {
      status: isApprove ? 'approved' : 'rejected',
      reviewedBy: String(actorEmail || 'admin').slice(0, 160),
      reviewedAt: now,
      rejectionReason,
      updatedAt: now,
    };

    const storePatch = isApprove
      ? {
          verificationLevel: 'owner_verified',
          verificationStatus: 'approved',
          verificationMethod: reqDoc.method,
          verificationRejectionReason: '',
          updatedAt: now,
        }
      : {
          verificationStatus: 'rejected',
          verificationRejectionReason: rejectionReason,
          updatedAt: now,
        };

    await reqRef.set(reqPatch, { merge: true });
    await getStoreRef(store.id).set(storePatch, { merge: true });
    if (isApprove) {
      await getOrgRef(store.organizationId).set(
        { verificationLevel: 'owner_verified', updatedAt: now },
        { merge: true }
      );
    }

    return {
      request: sanitizeRequestForClient({ ...reqDoc, ...reqPatch }),
      store: normalizeDoc(store.id, { ...store, ...storePatch }),
    };
  }

  return {
    getStoreById,
    getStoreByOrganizationId,
    activateStoreForOrganization,
    updateStoreProfile,
    getLatestVerificationRequestForStore,
    requestGooglePhoneVerification,
    requestDomainEmailVerification,
    confirmVerificationCode,
    startSocialDmVerification,
    submitSocialDmVerification,
    listStoreVerificationRequests,
    decideStoreVerificationRequest,
  };
}
