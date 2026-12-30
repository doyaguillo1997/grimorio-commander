import {
  WORKSPACE_ROLES,
  emailToDocId,
  isValidEmail,
  normalizeEmail,
} from '../../lib/admin-metrics.mjs';
import {
  INVITATIONS_COLLECTION,
  MEMBERSHIPS_COLLECTION,
  ORGANIZATIONS_COLLECTION,
  ORGANIZATION_TYPES,
  defaultOrgIdForUser,
  invitationDocId,
  membershipDocId,
  normalizeDoc,
} from './collections.mjs';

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
      const orgDoc = {
        schemaVersion: 1,
        type: 'store',
        name: ownerName || ownerEmail || 'Mi tienda',
        ownerUid,
        ownerEmail,
        ownerName,
        zoneCode: '',
        currency: 'eur',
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
    if (ownerName && (!existing.name || existing.name === 'Mi tienda')) patch.name = ownerName;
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
    currency = 'eur',
    ownerMeta = {},
  } = {}) {
    assertConnected();
    const cleanOwner = String(ownerUid || '').trim();
    if (!cleanOwner) throw new Error('ownerUid requerido');
    const orgType = ORGANIZATION_TYPES.includes(String(type)) ? String(type) : 'store';
    const now = new Date().toISOString();
    const orgRef = getDb().collection(ORGANIZATIONS_COLLECTION).doc();
    const orgDoc = {
      schemaVersion: 1,
      type: orgType,
      name: String(name || ownerMeta?.displayName || 'Nueva organización').trim().slice(0, 120),
      ownerUid: cleanOwner,
      ownerEmail: ownerMeta?.email ? normalizeEmail(ownerMeta.email).slice(0, 160) : '',
      ownerName: ownerMeta?.displayName ? String(ownerMeta.displayName).trim().slice(0, 100) : '',
      zoneCode: String(zoneCode || '').trim().slice(0, 24),
      currency: String(currency || 'eur').toLowerCase() === 'usd' ? 'usd' : 'eur',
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
    materializeInvitationsForUser,
    listOrganizationsForUser,
    getOrganizationAccess,
    listOrganizationMembers,
    addOrganizationMember,
    updateOrganizationMemberRole,
    removeOrganizationMember,
  };
}
