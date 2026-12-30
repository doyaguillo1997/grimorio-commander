import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createAppServer } from '../server.mjs';
import {
  aggregateServiceCosts,
  computeGlobalAdminStats,
  emailToDocId,
  hasPermission,
  isValidEmail,
  normalizeEmail,
  parseOwnerEmailsFromEnv,
  suggestPlanTier,
} from '../lib/admin-metrics.mjs';

import {
  DEFAULT_TOURNAMENT_PUBLIC_VISIBILITY,
  isEmailLikeName,
  isValidOrganizationSlug,
  mergeTournamentForStaff,
  normalizeTournamentPublicVisibility,
  sanitizePublicOrganizerName,
  splitTournamentRecord,
} from '../lib/tournament-privacy.mjs';
import {
  defaultOrgIdForUser,
  invitationDocId,
  membershipDocId,
} from '../db/firestore/collections.mjs';

function createMockAdminIamStore() {
  const events = new Map();
  const financials = new Map();
  const profiles = new Map();
  const organizations = new Map();
  const orgSlugs = new Map();
  const memberships = new Map();
  const invitations = new Map();
  const adminUsers = new Map();
  const auditLogs = [];
  const adminServices = new Map();
  const deletedAuthUids = [];
  const authMetadataByUid = new Map();
  let forceOrphanDeleteError = '';
  let seq = 1;

  const tokens = {
    'tok-owner': { uid: 'u-owner', email: 'owner@company.test', email_verified: true, name: 'Super Owner', firebase: { sign_in_provider: 'google.com' } },
    'tok-owner-password': { uid: 'u-owner-pw', email: 'owner@company.test', email_verified: true, name: 'Password Spoof', firebase: { sign_in_provider: 'password' } },
    'tok-admin': { uid: 'u-admin', email: 'ops@company.test', email_verified: true, name: 'Ops Admin', firebase: { sign_in_provider: 'google.com' } },
    'tok-viewer': { uid: 'u-viewer', email: 'finance@company.test', email_verified: true, name: 'Finance Viewer', firebase: { sign_in_provider: 'google.com' } },
    'tok-alice': { uid: 'u-alice', email: 'alice@shop.test', email_verified: true, name: 'Alice Shop', firebase: { sign_in_provider: 'google.com' } },
    'tok-bob': { uid: 'u-bob', email: 'bob@shop.test', email_verified: true, name: 'Bob Helper', firebase: { sign_in_provider: 'google.com' } },
    'tok-carol': { uid: 'u-carol', email: 'carol@shop.test', email_verified: true, name: 'Carol Viewer', firebase: { sign_in_provider: 'google.com' } },
    'tok-stranger': { uid: 'u-stranger', email: 'stranger@gmail.test', email_verified: true, name: 'Random Google', firebase: { sign_in_provider: 'google.com' } },
    'tok-old-auth': { uid: 'u-old-auth', email: 'olduser@gmail.test', email_verified: true, name: 'Old Empty Auth', firebase: { sign_in_provider: 'google.com' } },
    'tok-delete-fail': { uid: 'u-delete-fail', email: 'permfail@gmail.test', email_verified: true, name: 'Perm Fail', firebase: { sign_in_provider: 'google.com' } },
    'tok-member-only': { uid: 'u-member-only', email: 'teamowner@shop.test', email_verified: true, name: 'Team Owner', firebase: { sign_in_provider: 'google.com' } },
    'tok-unverified': { uid: 'u-unv', email: 'owner@company.test', email_verified: false, name: 'Fake Unverified', firebase: { sign_in_provider: 'google.com' } },
    'tok-unv-bob': { uid: 'u-unv-bob', email: 'bob@shop.test', email_verified: false, name: 'Unverified Bob', firebase: { sign_in_provider: 'google.com' } },
  };

  function ensureOrg(orgId, ownerUid = '', ownerMeta = {}) {
    if (!organizations.has(orgId)) {
      const safeName = sanitizePublicOrganizerName(ownerMeta.displayName, 'Mi tienda');
      organizations.set(orgId, {
        id: orgId,
        type: 'store',
        ownerUid,
        ownerEmail: ownerMeta.email ? normalizeEmail(ownerMeta.email) : '',
        ownerName: ownerMeta.displayName || '',
        name: safeName,
        nameLower: safeName.toLowerCase(),
        slug: null,
        listed: false,
        city: '',
        country: '',
        zoneCode: '',
        description: '',
        logoUrl: '',
        currency: 'eur',
        defaultPublicVisibility: { ...DEFAULT_TOURNAMENT_PUBLIC_VISIBILITY },
        billing: { planTier: null, status: 'active' },
      });
    } else if (ownerMeta.email || ownerMeta.displayName) {
      const prev = organizations.get(orgId);
      organizations.set(orgId, {
        ...prev,
        ...(ownerMeta.email && !prev.ownerEmail ? { ownerEmail: normalizeEmail(ownerMeta.email) } : {}),
        ...(ownerMeta.displayName && !prev.ownerName ? { ownerName: ownerMeta.displayName } : {}),
      });
    }
    return organizations.get(orgId);
  }

  function listMembersForOrg(orgId) {
    const out = [];
    const seen = new Set();
    for (const m of memberships.values()) {
      if (m.organizationId !== orgId || m.status !== 'active' || m.role === 'owner') continue;
      seen.add(normalizeEmail(m.email));
      out.push({ ...m, kind: 'member' });
    }
    for (const inv of invitations.values()) {
      if (inv.organizationId !== orgId || inv.status !== 'pending') continue;
      if (seen.has(normalizeEmail(inv.email))) continue;
      out.push({ ...inv, kind: 'invitation' });
    }
    return out;
  }

  return {
    backend: 'firestore',
    events,
    financials,
    memberships,
    invitations,
    organizations,
    deletedAuthUids,
    authMetadataByUid,
    setForceOrphanDeleteError(reason) {
      forceOrphanDeleteError = reason;
    },
    isConnected: () => true,
    getDbName: () => 'mock-admin-firestore',
    async connect() {
      return { connected: true, dbName: 'mock-admin-firestore' };
    },
    async verifyIdToken(token) {
      const u = tokens[token];
      if (!u) throw new Error('Invalid token');
      return u;
    },
    async getUserProfile(uid) {
      return profiles.get(uid) || { uid, preferences: { theme: 'chaos' } };
    },
    async getUserAdminStatus(uid) {
      return profiles.get(uid)?.adminMeta?.status || 'active';
    },
    async deleteOrphanAuthUserIfNoAppData(uid, { email } = {}) {
      const orgId = defaultOrgIdForUser(uid);
      const hasProfile = profiles.has(uid);
      const hasOrg = organizations.has(orgId);
      const hasTournaments = Array.from(events.values()).some((ev) => ev.createdByUid === uid);
      if (hasProfile || hasOrg || hasTournaments) {
        return { deleted: false, reason: 'has_app_data' };
      }
      const hasMem = Array.from(memberships.values()).some((m) => m.uid === uid);
      const norm = email ? normalizeEmail(email) : '';
      const hasInv = norm && Array.from(invitations.values()).some((i) => normalizeEmail(i.email) === norm);
      if (hasMem || hasInv) {
        return { deleted: false, reason: 'has_shared_workspace_access' };
      }
      const meta = authMetadataByUid.get(uid);
      if (meta) {
        const createdMs = Date.parse(meta.creationTime || '');
        const lastSignInMs = Date.parse(meta.lastSignInTime || '');
        if (Number.isFinite(createdMs) && Number.isFinite(lastSignInMs) && Math.abs(lastSignInMs - createdMs) > 60_000) {
          return { deleted: false, reason: 'existing_auth_account' };
        }
      }
      if (forceOrphanDeleteError) {
        return { deleted: false, reason: forceOrphanDeleteError };
      }
      deletedAuthUids.push(uid);
      return { deleted: true };
    },
    async upsertUserProfile(uid, patch = {}) {
      const prev = profiles.get(uid) || { uid };
      const next = { ...prev, ...patch, uid, updatedAt: new Date().toISOString() };
      profiles.set(uid, next);
      return next;
    },
    async listTournaments({ format, currency } = {}, { organizationId } = {}) {
      const out = [];
      for (const ev of events.values()) {
        if (ev.organizationId !== organizationId) continue;
        const fin = financials.get(`${organizationId}/${ev.id}`) || null;
        const merged = mergeTournamentForStaff(ev, fin);
        if (format && merged.format !== format) continue;
        if (currency && merged.currency !== currency) continue;
        out.push(merged);
      }
      return out;
    },
    async insertTournament(doc, { organizationId, uid, status = 'draft', ownerMeta } = {}) {
      const orgId = organizationId || defaultOrgIdForUser(uid);
      if (ownerMeta && orgId === defaultOrgIdForUser(uid)) {
        ensureOrg(orgId, uid, ownerMeta);
        const prev = profiles.get(uid) || { uid };
        profiles.set(uid, {
          ...prev,
          ...(ownerMeta.email ? { email: ownerMeta.email } : {}),
          ...(ownerMeta.displayName ? { displayName: ownerMeta.displayName } : {}),
        });
      }
      const id = `t-${seq++}`;
      const { eventDoc, financialDoc } = splitTournamentRecord(doc, {
        tournamentId: id,
        organizationId: orgId,
        createdByUid: uid,
        status,
      });
      events.set(id, { id, ...eventDoc });
      financials.set(`${orgId}/${id}`, { id, ...financialDoc });
      return mergeTournamentForStaff({ id, ...eventDoc }, financialDoc);
    },
    async deleteTournament(id, { organizationId } = {}) {
      const ev = events.get(id);
      if (!ev || ev.organizationId !== organizationId) return false;
      events.delete(id);
      financials.delete(`${organizationId}/${id}`);
      return true;
    },
    async aggregateOrganizationSummary(filters = {}, { organizationId } = {}) {
      const items = await this.listTournaments(filters, { organizationId });
      return { byFormat: [], byMonth: [], totals: { tournaments: items.length } };
    },
    async listOrganizationsForUser({ uid, email, emailVerified, displayName }) {
      const norm = normalizeEmail(email);
      if (emailVerified && isValidEmail(norm)) {
        for (const [invId, inv] of Array.from(invitations.entries())) {
          if (normalizeEmail(inv.email) === norm && inv.status === 'pending') {
            const mId = membershipDocId(inv.organizationId, uid);
            memberships.set(mId, {
              id: mId,
              organizationId: inv.organizationId,
              uid,
              email: norm,
              displayName: displayName || inv.displayName || '',
              role: inv.role,
              status: 'active',
            });
            invitations.delete(invId);
          }
        }
      }
      const ownOrgId = defaultOrgIdForUser(uid);
      const out = [{ organizationId: ownOrgId, name: displayName || email || 'Mi tienda', ownerUid: uid, ownerEmail: norm, ownerName: displayName || norm, role: 'owner', isOwn: true }];
      for (const m of memberships.values()) {
        if (m.uid !== uid || m.status !== 'active' || m.organizationId === ownOrgId) continue;
        const org = organizations.get(m.organizationId) || {};
        out.push({
          organizationId: m.organizationId,
          name: org.name || m.organizationId,
          ownerUid: org.ownerUid || '',
          ownerEmail: org.ownerEmail || '',
          ownerName: org.ownerName || org.ownerEmail || m.organizationId,
          role: m.role,
          isOwn: false,
        });
      }
      return out;
    },
    async getOrganizationAccess({ organizationId, uid, email, emailVerified, displayName }) {
      if (organizationId === defaultOrgIdForUser(uid)) {
        return { organizationId, role: 'owner', isOwn: true, ownerUid: uid };
      }
      const org = organizations.get(organizationId);
      const mId = membershipDocId(organizationId, uid);
      const existingMem = memberships.get(mId);
      if (existingMem && existingMem.status === 'active') {
        return { organizationId, role: existingMem.role, isOwn: existingMem.role === 'owner', ownerUid: org?.ownerUid || '' };
      }
      const norm = normalizeEmail(email);
      if (emailVerified && isValidEmail(norm)) {
        const invId = invitationDocId(organizationId, norm);
        const inv = invitations.get(invId);
        if (inv && inv.status !== 'revoked') {
          memberships.set(mId, {
            id: mId,
            organizationId,
            uid,
            email: norm,
            displayName: displayName || inv.displayName || '',
            role: inv.role,
            status: 'active',
          });
          invitations.delete(invId);
          return { organizationId, role: inv.role, isOwn: inv.role === 'owner', ownerUid: org?.ownerUid || '' };
        }
      }
      return null;
    },
    async getOrganization(organizationId) {
      return organizations.get(organizationId) || null;
    },
    async updateOrganizationProfile(organizationId, patch = {}, { ownerUid = '', ownerMeta = {} } = {}) {
      if (ownerUid && organizationId === defaultOrgIdForUser(ownerUid)) {
        ensureOrg(organizationId, ownerUid, ownerMeta);
      }
      const existing = organizations.get(organizationId);
      if (!existing) {
        const err = new Error('Organización no encontrada');
        err.statusCode = 404;
        throw err;
      }
      const prevSlug = existing.slug || null;
      const next = { ...existing };
      if ('name' in patch) {
        const clean = String(patch.name || '').trim();
        if (!clean || isEmailLikeName(clean)) {
          const err = new Error('Nombre comercial inválido');
          err.statusCode = 400;
          throw err;
        }
        next.name = clean;
        next.nameLower = clean.toLowerCase();
      }
      if ('listed' in patch) {
        if (typeof patch.listed !== 'boolean') {
          const err = new Error('listed debe ser booleano');
          err.statusCode = 400;
          throw err;
        }
        next.listed = patch.listed;
      }
      if ('slug' in patch) {
        if (patch.slug === null || String(patch.slug).trim() === '') {
          next.slug = null;
        } else {
          const cand = String(patch.slug).trim().toLowerCase();
          if (!isValidOrganizationSlug(cand)) {
            const err = new Error('Slug inválido o reservado');
            err.statusCode = 400;
            throw err;
          }
          next.slug = cand;
        }
      }
      if ('zoneCode' in patch) next.zoneCode = String(patch.zoneCode || '').trim();
      if ('defaultPublicVisibility' in patch) {
        next.defaultPublicVisibility = normalizeTournamentPublicVisibility(
          patch.defaultPublicVisibility,
          existing.defaultPublicVisibility
        );
      }
      if (next.listed) {
        if (!isValidOrganizationSlug(next.slug)) {
          const err = new Error('Slug requerido para listar');
          err.statusCode = 400;
          throw err;
        }
        if (!next.name || isEmailLikeName(next.name)) {
          const err = new Error('Nombre comercial requerido');
          err.statusCode = 400;
          throw err;
        }
      }
      if (next.slug !== prevSlug) {
        if (next.slug && orgSlugs.has(next.slug) && orgSlugs.get(next.slug) !== organizationId) {
          const err = new Error('Ese slug público ya está en uso');
          err.statusCode = 409;
          throw err;
        }
        if (prevSlug && orgSlugs.get(prevSlug) === organizationId) {
          orgSlugs.delete(prevSlug);
        }
        if (next.slug) {
          orgSlugs.set(next.slug, organizationId);
        }
      }
      organizations.set(organizationId, next);
      return next;
    },
    async listOrganizationMembers(organizationId) {
      return listMembersForOrg(organizationId);
    },
    async addOrganizationMember(organizationId, { email, role, displayName, invitedBy, ownerUid, ownerMeta }) {
      if (ownerUid) ensureOrg(organizationId, ownerUid, ownerMeta);
      const norm = normalizeEmail(email);
      const invId = invitationDocId(organizationId, norm);
      const rec = { id: invId, organizationId, email: norm, role, displayName: displayName || '', status: 'pending', invitedBy, kind: 'invitation' };
      invitations.set(invId, rec);
      return rec;
    },
    async updateOrganizationMemberRole(organizationId, memberId, role) {
      if (memberships.has(memberId) && memberships.get(memberId).organizationId === organizationId) {
        const next = { ...memberships.get(memberId), role };
        memberships.set(memberId, next);
        return next;
      }
      if (invitations.has(memberId) && invitations.get(memberId).organizationId === organizationId) {
        const next = { ...invitations.get(memberId), role };
        invitations.set(memberId, next);
        return next;
      }
      return null;
    },
    async removeOrganizationMember(organizationId, memberId) {
      if (memberships.has(memberId) && memberships.get(memberId).organizationId === organizationId) {
        memberships.delete(memberId);
        return true;
      }
      if (invitations.has(memberId) && invitations.get(memberId).organizationId === organizationId) {
        invitations.delete(memberId);
        return true;
      }
      const targetEmailId = memberId.includes(`${organizationId}_`)
        ? memberId.slice(organizationId.length + 1)
        : memberId;
      for (const [id, m] of Array.from(memberships.entries())) {
        if (m.organizationId === organizationId && emailToDocId(m.email) === targetEmailId) {
          memberships.delete(id);
          return true;
        }
      }
      return false;
    },
    async listAdminUsers() {
      return Array.from(adminUsers.values());
    },
    async getAdminUserByEmail(email) {
      return adminUsers.get(emailToDocId(email)) || null;
    },
    async upsertAdminUser({ email, role, displayName, addedBy }) {
      const norm = normalizeEmail(email);
      const id = emailToDocId(norm);
      const rec = { id, email: norm, role, displayName: displayName || '', active: true, addedBy };
      adminUsers.set(id, rec);
      return rec;
    },
    async removeAdminUser(idOrEmail) {
      const id = String(idOrEmail).includes('@') ? emailToDocId(idOrEmail) : idOrEmail;
      return adminUsers.delete(id);
    },
    async appendAdminAuditLog(entry) {
      const rec = { id: `log-${seq++}`, ...entry, createdAt: new Date().toISOString() };
      auditLogs.unshift(rec);
      return rec;
    },
    async listAdminAuditLogs({ limit = 100 } = {}) {
      return auditLogs.slice(0, limit);
    },
    async listAdminServices() {
      return Array.from(adminServices.values());
    },
    async upsertAdminService(svc) {
      const id = svc.id || `svc-${seq++}`;
      const rawCurrency =
        svc.currency === undefined || svc.currency === null || String(svc.currency).trim() === ''
          ? 'USD'
          : String(svc.currency).trim().toUpperCase();
      if (!['EUR', 'USD'].includes(rawCurrency)) {
        throw new Error('Divisa inválida. Valores permitidos: EUR, USD');
      }
      const rec = {
        id,
        name: svc.name,
        category: svc.category || 'external-api',
        monthlyCostUsd: svc.monthlyCostUsd ?? null,
        currency: rawCurrency,
        monthlyUsageLabel: svc.monthlyUsageLabel || '',
        consoleUrl: svc.consoleUrl || '',
        notes: svc.notes || '',
        source: svc.monthlyCostUsd != null ? 'configured' : 'link-only',
        custom: true,
      };
      adminServices.set(id, rec);
      return rec;
    },
    async removeAdminService(id) {
      return adminServices.delete(id);
    },
    async listAllUsersDataForAdmin() {
      const allUids = new Set(profiles.keys());
      for (const org of organizations.values()) {
        if (org.ownerUid) allUids.add(org.ownerUid);
      }
      const users = [];
      const tMap = new Map();
      const mMap = new Map();
      for (const uid of allUids) {
        const orgId = defaultOrgIdForUser(uid);
        const org = organizations.get(orgId);
        const p = profiles.get(uid) || { uid };
        users.push({
          ...p,
          adminMeta: {
            ...(p.adminMeta || { planTier: null, status: 'active', adminNote: '' }),
            ...(org?.billing && 'planTier' in org.billing ? { planTier: org.billing.planTier } : {}),
          },
        });
        const orgTournaments = [];
        for (const ev of events.values()) {
          if (ev.organizationId === orgId) {
            orgTournaments.push(mergeTournamentForStaff(ev, financials.get(`${orgId}/${ev.id}`) || null));
          }
        }
        tMap.set(uid, orgTournaments);
        mMap.set(uid, listMembersForOrg(orgId));
      }
      return { users, tournamentsByUser: tMap, membersByUser: mMap };
    },
    async updateUserAdminMeta(uid, patch, updatedBy) {
      const prev = profiles.get(uid) || { uid };
      const adminMeta = {
        ...(prev.adminMeta || { planTier: null, status: 'active', adminNote: '' }),
        ...patch,
        updatedBy,
        updatedAt: new Date().toISOString(),
      };
      profiles.set(uid, { ...prev, adminMeta });
      if ('planTier' in patch) {
        const orgId = defaultOrgIdForUser(uid);
        const org = ensureOrg(orgId, uid);
        org.billing = { ...(org.billing || {}), planTier: adminMeta.planTier };
      }
      return adminMeta;
    },
    async close() {},
  };
}

describe('Admin Metrics Unit Tests', () => {
  it('normalizes/validates emails and parses ADMIN_OWNER_EMAILS', () => {
    assert.equal(normalizeEmail('  Owner@Test.COM '), 'owner@test.com');
    assert.equal(isValidEmail('valid@example.com'), true);
    assert.equal(isValidEmail('not-an-email'), false);
    assert.deepEqual(
      parseOwnerEmailsFromEnv({ ADMIN_OWNER_EMAILS: ' Admin@A.com, bad ,owner@b.com, admin@a.com ' }),
      ['admin@a.com', 'owner@b.com']
    );
  });

  it('enforces admin role permission matrix', () => {
    assert.equal(hasPermission('owner', 'admins:manage'), true);
    assert.equal(hasPermission('admin', 'admins:manage'), false);
    assert.equal(hasPermission('admin', 'users:manage'), true);
    assert.equal(hasPermission('admin', 'audit:read'), true);
    assert.equal(hasPermission('viewer', 'stats:read'), true);
    assert.equal(hasPermission('viewer', 'users:manage'), false);
    assert.equal(hasPermission('viewer', 'audit:read'), false);
  });

  it('computes user consumption, plan suggestions, and global stats', () => {
    assert.equal(suggestPlanTier({ tournamentsCount: 2, totalPlayers: 16, totalPrizeMarketVolume: 200, membersCount: 0 }).tier, 'free');
    assert.equal(suggestPlanTier({ tournamentsCount: 10, totalPlayers: 80, totalPrizeMarketVolume: 400, membersCount: 0 }).tier, 'pro');
    assert.equal(suggestPlanTier({ tournamentsCount: 35, totalPlayers: 100, totalPrizeMarketVolume: 100, membersCount: 0 }).tier, 'enterprise');

    const stats = computeGlobalAdminStats({
      users: [{ uid: 'u1', email: 'shop@test.com', displayName: 'Shop 1' }],
      tournamentsByUser: new Map([
        [
          'u1',
          [
            { format: 'commander', currency: 'eur', playedAt: '2026-11-10', players: 16, totalRevenue: 240, totalCost: 160, netProfit: 80, prizeMarketTotal: 200, prizeCostTotal: 140 },
            { format: 'modern', currency: 'eur', playedAt: '2026-12-10', players: 24, totalRevenue: 360, totalCost: 220, netProfit: 140, prizeMarketTotal: 300, prizeCostTotal: 200 },
          ],
        ],
      ]),
      membersByUser: new Map([['u1', [{ email: 'staff@test.com', role: 'editor' }]]]),
      admins: [{ email: 'owner@test.com', role: 'owner' }],
    });

    assert.equal(stats.totals.users, 1);
    assert.equal(stats.totals.tournaments, 2);
    assert.equal(stats.totals.players, 40);
    assert.equal(stats.totals.prizeMarketVolume, 500);
    assert.equal(stats.totals.iamMembers, 1);
    assert.equal(stats.byFormat.length, 2);
    assert.equal(stats.byMonth.length, 2);
  });

  it('aggregates live BigQuery billing + Monitoring when available and falls back honestly otherwise', async () => {
    const fallback = await aggregateServiceCosts({
      env: { GOOGLE_CLOUD_PROJECT: 'demo-proj' },
      globalTotals: { users: 5, tournaments: 12, storageBytes: 50_000 },
      customServices: [{ id: 'c1', name: 'Email API', monthlyCostUsd: 9.5, source: 'configured', custom: true }],
      tokenProvider: async () => '',
    });
    assert.equal(fallback.mode, 'estimated');
    assert.equal(fallback.integrations.bigQueryBilling.available, false);
    assert.equal(fallback.totalMonthlyCost, 9.5);
    assert.ok(fallback.services.some((s) => s.id === 'cloud-run' && s.source === 'link-only'));

    const mockFetch = async (url) => {
      if (url.includes('bigquery.googleapis.com')) {
        return {
          ok: true,
          async json() {
            return {
              rows: [
                { f: [{ v: 'Cloud Run' }, { v: '12.40' }, { v: 'EUR' }] },
                { f: [{ v: 'Cloud Firestore' }, { v: '3.10' }, { v: 'EUR' }] },
                { f: [{ v: 'Secret Manager' }, { v: '0.50' }, { v: 'EUR' }] },
              ],
            };
          },
        };
      }
      return {
        ok: true,
        async json() {
          return { timeSeries: [{ points: [{ value: { int64Value: '4200' } }] }] };
        },
      };
    };

    const live = await aggregateServiceCosts({
      env: {
        GOOGLE_CLOUD_PROJECT: 'demo-proj',
        BILLING_BIGQUERY_DATASET: 'billing',
        BILLING_BIGQUERY_TABLE: 'export_v1',
      },
      globalTotals: { users: 5, tournaments: 12, storageBytes: 50_000 },
      fetchImpl: mockFetch,
      tokenProvider: async () => 'fake-adc-token',
    });
    assert.equal(live.mode, 'live-billing');
    assert.equal(live.currency, 'EUR');
    assert.equal(live.totalMonthlyCost, 16);
    assert.equal(live.hasMixedCurrencies, false);
    assert.equal(live.services.find((s) => s.id === 'cloud-run')?.source, 'live-billing');
    assert.ok(live.services.some((s) => s.name === 'Secret Manager'));

    // Mixed currency: EUR BigQuery + USD custom service must NOT blindly add 16 + 20 = 36 EUR
    const mixed = await aggregateServiceCosts({
      env: {
        GOOGLE_CLOUD_PROJECT: 'demo-proj',
        BILLING_BIGQUERY_DATASET: 'billing',
        BILLING_BIGQUERY_TABLE: 'export_v1',
      },
      globalTotals: { users: 5, tournaments: 12, storageBytes: 50_000 },
      customServices: [{ id: 'c2', name: 'Email API', monthlyCostUsd: 20, currency: 'USD', source: 'configured', custom: true }],
      fetchImpl: mockFetch,
      tokenProvider: async () => 'fake-adc-token',
    });
    assert.equal(mixed.currency, 'EUR');
    assert.equal(mixed.totalMonthlyCost, 16);
    assert.equal(mixed.hasMixedCurrencies, true);
    assert.deepEqual(mixed.totalsByCurrency, { EUR: 16, USD: 20 });

    // Single non-zero custom EUR service with free-tier 0 USD defaults must NOT report 0 USD total
    const eurOnly = await aggregateServiceCosts({
      env: { GOOGLE_CLOUD_PROJECT: 'demo-proj' },
      globalTotals: { users: 5, tournaments: 12, storageBytes: 50_000 },
      customServices: [{ id: 'c3', name: 'Resend EU', monthlyCostUsd: 18.5, currency: 'EUR', source: 'configured', custom: true }],
      tokenProvider: async () => '',
    });
    assert.equal(eurOnly.currency, 'EUR');
    assert.equal(eurOnly.totalMonthlyCost, 18.5);
    assert.equal(eurOnly.hasMixedCurrencies, false);
    assert.equal(eurOnly.totalsByCurrency.EUR, 18.5);

    // Multi-currency tournament stats
    const multiCur = computeGlobalAdminStats({
      users: [{ uid: 'u1', email: 'a@test.com' }],
      tournamentsByUser: new Map([
        [
          'u1',
          [
            { format: 'commander', currency: 'eur', playedAt: '2026-11-10', players: 8, totalRevenue: 100 },
            { format: 'modern', currency: 'usd', playedAt: '2026-12-10', players: 8, totalRevenue: 120 },
          ],
        ],
      ]),
    });
    assert.equal(multiCur.totals.hasMixedCurrencies, true);
    assert.equal(multiCur.byCurrency.length, 2);
  });
});

describe('Admin Portal & Account IAM Integration Tests', () => {
  let app;
  let store;
  let baseUrl;
  let adminIdCreated;
  let viewerIdCreated;
  let aliceTournamentId;
  let bobMemberId;

  before(async () => {
    store = createMockAdminIamStore();
    app = await createAppServer({
      store,
      authRequired: true,
      rateLimitMax: 200,
      env: {
        ...process.env,
        ADMIN_OWNER_EMAILS: 'owner@company.test',
        GOOGLE_CLOUD_PROJECT: 'tournament-calc-mtg',
      },
      adminTokenProvider: async () => '',
    });
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    const { port } = app.server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    if (app) await app.close();
  });

  it('serves /admin with noindex and keeps main app free of /admin links', async () => {
    const res = await fetch(`${baseUrl}/admin`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
    const adminHtml = await res.text();
    assert.ok(adminHtml.includes('Identificarse con Google'));
    assert.equal(adminHtml.includes('type="password"'), false);
    assert.equal(adminHtml.includes('Crear cuenta'), false);
    assert.equal(adminHtml.includes('type="date"'), false);
    assert.ok(adminHtml.includes('/admin/admin.js'));
    assert.ok(adminHtml.includes('/admin/admin.css'));
    assert.equal(adminHtml.includes('./admin.js'), false);
    assert.equal(adminHtml.includes('./admin.css'), false);

    const jsRes = await fetch(`${baseUrl}/admin/admin.js`);
    assert.equal(jsRes.status, 200);
    const cssRes = await fetch(`${baseUrl}/admin/admin.css`);
    assert.equal(cssRes.status, 200);

    for (const file of ['public/index.html', 'public/app.js', 'public/auth.js']) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(content.includes('/admin'), false, `Main app file ${file} must not link to /admin`);
    }
  });

  it('blocks unauthenticated, unverified, non-Google, and non-admin callers from /api/admin/*', async () => {
    assert.equal((await fetch(`${baseUrl}/api/admin/me`)).status, 401);
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/me`, { headers: { Authorization: 'Bearer tok-unverified' } })).status,
      403
    );
    const pwRes = await fetch(`${baseUrl}/api/admin/me`, { headers: { Authorization: 'Bearer tok-owner-password' } });
    assert.equal(pwRes.status, 403);
    const pwBody = await pwRes.json();
    assert.equal(pwBody.code, 'non_google_provider');
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/me`, { headers: { Authorization: 'Bearer tok-alice' } })).status,
      403
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/overview`, { headers: { Authorization: 'Bearer tok-alice' } })).status,
      403
    );
  });

  it('allows env-configured owner to manage admin IAM and enforces RBAC strictly', async () => {
    const ownerH = { Authorization: 'Bearer tok-owner', 'Content-Type': 'application/json' };
    const me = await (await fetch(`${baseUrl}/api/admin/me`, { headers: ownerH })).json();
    assert.equal(me.ok, true);
    assert.equal(me.admin.role, 'owner');
    assert.equal(me.admin.source, 'env');

    // Owner cannot delete env-protected owner
    const delEnv = await fetch(`${baseUrl}/api/admin/iam/${encodeURIComponent('env:owner@company.test')}`, {
      method: 'DELETE',
      headers: ownerH,
    });
    assert.equal(delEnv.status, 400);

    // Owner adds admin & viewer
    const addAdmin = await (
      await fetch(`${baseUrl}/api/admin/iam`, {
        method: 'POST',
        headers: ownerH,
        body: JSON.stringify({ email: 'ops@company.test', role: 'admin', displayName: 'Ops' }),
      })
    ).json();
    assert.equal(addAdmin.ok, true);
    adminIdCreated = addAdmin.admin.id;

    const addViewer = await (
      await fetch(`${baseUrl}/api/admin/iam`, {
        method: 'POST',
        headers: ownerH,
        body: JSON.stringify({ email: 'finance@company.test', role: 'viewer', displayName: 'Finance' }),
      })
    ).json();
    assert.equal(addViewer.ok, true);
    viewerIdCreated = addViewer.admin.id;

    // Admin can read audit & overview, cannot manage IAM
    const adminH = { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' };
    assert.equal((await fetch(`${baseUrl}/api/admin/overview`, { headers: adminH })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/admin/audit`, { headers: adminH })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/admin/iam`, { headers: adminH })).status, 403);

    // Viewer can read stats/costs/users, cannot read audit or mutate users/IAM
    const viewerH = { Authorization: 'Bearer tok-viewer', 'Content-Type': 'application/json' };
    assert.equal((await fetch(`${baseUrl}/api/admin/overview`, { headers: viewerH })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/admin/costs`, { headers: viewerH })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/admin/audit`, { headers: viewerH })).status, 403);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/admin/users/u-alice`, {
          method: 'PATCH',
          headers: viewerH,
          body: JSON.stringify({ planTier: 'pro' }),
        })
      ).status,
      403
    );

    // Audit log recorded denied logins + additions
    const audit = await (await fetch(`${baseUrl}/api/admin/audit`, { headers: ownerH })).json();
    assert.ok(audit.logs.some((l) => l.action === 'admin.login_denied'));
    assert.ok(audit.logs.some((l) => l.action === 'admin.added'));

    // Cleanup admin/viewer works
    assert.equal((await fetch(`${baseUrl}/api/admin/iam/${adminIdCreated}`, { method: 'DELETE', headers: ownerH })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/admin/iam/${viewerIdCreated}`, { method: 'DELETE', headers: ownerH })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/admin/me`, { headers: adminH })).status, 403);
  });

  it('supports custom external service registration, editing with EUR currency, and deletion in /api/admin/costs', async () => {
    const ownerH = { Authorization: 'Bearer tok-owner', 'Content-Type': 'application/json' };
    const created = await (
      await fetch(`${baseUrl}/api/admin/services`, {
        method: 'POST',
        headers: ownerH,
        body: JSON.stringify({
          name: 'Resend API',
          category: 'email',
          monthlyCostUsd: 20,
          currency: 'USD',
          monthlyUsageLabel: '10k emails/mes',
          consoleUrl: 'https://resend.com/overview',
        }),
      })
    ).json();
    assert.equal(created.ok, true);
    assert.equal(created.service.currency, 'USD');

    // Invalid currency rejected on both POST and PUT
    assert.equal(
      (
        await fetch(`${baseUrl}/api/admin/services`, {
          method: 'POST',
          headers: ownerH,
          body: JSON.stringify({ name: 'Bad Cur', currency: 'GBP', monthlyCostUsd: 5 }),
        })
      ).status,
      400
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/admin/services/${created.service.id}`, {
          method: 'PUT',
          headers: ownerH,
          body: JSON.stringify({ name: 'Resend API', currency: 'JPY' }),
        })
      ).status,
      400
    );

    // Nonexistent ID returns 404 on PUT
    assert.equal(
      (
        await fetch(`${baseUrl}/api/admin/services/does-not-exist`, {
          method: 'PUT',
          headers: ownerH,
          body: JSON.stringify({ name: 'Ghost', currency: 'EUR' }),
        })
      ).status,
      404
    );

    // Edit existing custom service to EUR via PUT
    const updatedRes = await fetch(`${baseUrl}/api/admin/services/${created.service.id}`, {
      method: 'PUT',
      headers: ownerH,
      body: JSON.stringify({
        name: 'Resend EU',
        category: 'email',
        monthlyCostUsd: 18.5,
        currency: 'EUR',
        monthlyUsageLabel: '',
        consoleUrl: '',
        notes: 'Facturado en euros',
      }),
    });
    assert.equal(updatedRes.status, 200);
    const updated = await updatedRes.json();
    assert.equal(updated.ok, true);
    assert.equal(updated.service.name, 'Resend EU');
    assert.equal(updated.service.currency, 'EUR');
    assert.equal(updated.service.monthlyCostUsd, 18.5);

    const costs = await (await fetch(`${baseUrl}/api/admin/costs`, { headers: ownerH })).json();
    const svc = costs.services.find((s) => s.id === created.service.id);
    assert.ok(svc);
    assert.equal(svc.name, 'Resend EU');
    assert.equal(svc.monthlyCost, 18.5);
    assert.equal(svc.currency, 'EUR');
    assert.equal(svc.monthlyUsageLabel, '');
    assert.equal(svc.rawConsoleUrl, '');
    assert.equal(costs.currency, 'EUR');
    assert.equal(costs.totalMonthlyCost, 18.5);
    assert.equal(costs.totalsByCurrency.EUR, 18.5);

    // Malformed id on POST must return 400 instead of silently creating a new record
    assert.equal(
      (
        await fetch(`${baseUrl}/api/admin/services`, {
          method: 'POST',
          headers: ownerH,
          body: JSON.stringify({ id: '!!!', name: 'Malformed' }),
        })
      ).status,
      400
    );

    // Re-updating via POST with id merges existing fields (does not wipe EUR/notes/cost)
    const postUpdateRes = await fetch(`${baseUrl}/api/admin/services`, {
      method: 'POST',
      headers: ownerH,
      body: JSON.stringify({
        id: created.service.id,
        name: 'Resend EU v2',
      }),
    });
    assert.equal(postUpdateRes.status, 200);
    const costsAfterPost = await (await fetch(`${baseUrl}/api/admin/costs`, { headers: ownerH })).json();
    assert.equal(costsAfterPost.services.filter((s) => s.id === created.service.id).length, 1);
    const mergedSvc = costsAfterPost.services.find((s) => s.id === created.service.id);
    assert.equal(mergedSvc.name, 'Resend EU v2');
    assert.equal(mergedSvc.currency, 'EUR');
    assert.equal(mergedSvc.monthlyCost, 18.5);
    assert.equal(mergedSvc.notes, 'Facturado en euros');

    // Non-owner admin/viewer cannot PUT custom services
    const tmpAdmin = await (
      await fetch(`${baseUrl}/api/admin/iam`, {
        method: 'POST',
        headers: ownerH,
        body: JSON.stringify({ email: 'ops@company.test', role: 'admin', displayName: 'Ops' }),
      })
    ).json();
    assert.equal(
      (
        await fetch(`${baseUrl}/api/admin/services/${created.service.id}`, {
          method: 'PUT',
          headers: { Authorization: 'Bearer tok-admin', 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Unauthorized Edit' }),
        })
      ).status,
      403
    );
    await fetch(`${baseUrl}/api/admin/iam/${tmpAdmin.admin.id}`, { method: 'DELETE', headers: ownerH });

    // PUT with monthlyCostUsd: null clears cost back to link-only
    const linkOnlyRes = await fetch(`${baseUrl}/api/admin/services/${created.service.id}`, {
      method: 'PUT',
      headers: ownerH,
      body: JSON.stringify({ monthlyCostUsd: null }),
    });
    assert.equal(linkOnlyRes.status, 200);
    const linkOnlyBody = await linkOnlyRes.json();
    assert.equal(linkOnlyBody.service.monthlyCostUsd, null);
    assert.equal(linkOnlyBody.service.source, 'link-only');

    const audit = await (await fetch(`${baseUrl}/api/admin/audit`, { headers: ownerH })).json();
    assert.ok(audit.logs.some((l) => l.action === 'service.updated' && l.details?.currency === 'EUR'));

    assert.equal(
      (await fetch(`${baseUrl}/api/admin/services/${created.service.id}`, { method: 'DELETE', headers: ownerH })).status,
      200
    );
  });

  it('enforces Account IAM organization sharing, invitations, verification, and revocation', async () => {
    const aliceH = { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' };
    const bobH = { Authorization: 'Bearer tok-bob', 'Content-Type': 'application/json', 'X-Organization-Id': 'org_u-alice' };
    const carolH = { Authorization: 'Bearer tok-carol', 'Content-Type': 'application/json', 'X-Organization-Id': 'org_u-alice' };

    // Alice creates a tournament (canonical buildTournamentRecord payload)
    const t1 = await (
      await fetch(`${baseUrl}/api/tournaments`, {
        method: 'POST',
        headers: aliceH,
        body: JSON.stringify({
          name: 'Alice Friday',
          playedAt: '2026-12-20',
          format: 'commander',
          currency: 'eur',
          actualPlayers: 16,
          config: { players: 16, currency: 'eur', profitMode: 'entry', fixedEntryFee: 15, prizes: [{ kind: 'voucher', faceValue: 120, storeMarginPct: 40, qty: 1 }] },
        }),
      })
    ).json();
    aliceTournamentId = t1.item.id;

    // Before invite, Bob cannot access Alice's org
    assert.equal((await fetch(`${baseUrl}/api/tournaments`, { headers: bobH })).status, 403);

    // Alice invites Bob as editor and Carol as viewer (stored as pending invitations)
    const addBob = await (
      await fetch(`${baseUrl}/api/account/members`, {
        method: 'POST',
        headers: aliceH,
        body: JSON.stringify({ email: 'bob@shop.test', role: 'editor' }),
      })
    ).json();
    assert.equal(addBob.ok, true);
    assert.equal(addBob.member.kind, 'invitation');
    bobMemberId = addBob.member.id;

    assert.equal(
      (
        await fetch(`${baseUrl}/api/account/members`, {
          method: 'POST',
          headers: aliceH,
          body: JSON.stringify({ email: 'carol@shop.test', role: 'viewer' }),
        })
      ).status,
      201
    );

    // Unverified Bob cannot spoof access even though email string matches
    assert.equal(
      (
        await fetch(`${baseUrl}/api/tournaments`, {
          headers: { Authorization: 'Bearer tok-unv-bob', 'X-Organization-Id': 'org_u-alice' },
        })
      ).status,
      403
    );

    // Bob sees shared org in /api/account/workspaces (materializes pending invitation into membership)
    const bobWs = await (await fetch(`${baseUrl}/api/account/workspaces`, { headers: { Authorization: 'Bearer tok-bob' } })).json();
    assert.equal(bobWs.workspaces.length, 2);
    assert.ok(store.memberships.has('org_u-alice_u-bob'));

    // Carol (viewer) can read but cannot create, delete, or manage members
    assert.equal((await fetch(`${baseUrl}/api/tournaments`, { headers: carolH })).status, 200);
    assert.equal(
      (await fetch(`${baseUrl}/api/tournaments`, { method: 'POST', headers: carolH, body: JSON.stringify({ name: 'Bad' }) })).status,
      403
    );
    assert.equal((await fetch(`${baseUrl}/api/tournaments/${aliceTournamentId}`, { method: 'DELETE', headers: carolH })).status, 403);
    assert.equal(
      (await fetch(`${baseUrl}/api/account/members`, { method: 'POST', headers: carolH, body: JSON.stringify({ email: 'z@shop.test', role: 'viewer' }) })).status,
      403
    );

    // Bob (editor) can read and create tournaments in Alice's organization, cannot manage members or org profile
    const bobT = await fetch(`${baseUrl}/api/tournaments`, {
      method: 'POST',
      headers: bobH,
      body: JSON.stringify({
        name: 'Bob Added For Alice',
        playedAt: '2026-12-21',
        format: 'modern',
        currency: 'eur',
        actualPlayers: 12,
        config: { players: 12, currency: 'eur', profitMode: 'entry', fixedEntryFee: 10, prizes: [{ kind: 'voucher', faceValue: 80, storeMarginPct: 40, qty: 1 }] },
      }),
    });
    assert.equal(bobT.status, 201);
    const bobTBody = await bobT.json();
    assert.equal(bobTBody.item.organizationId, 'org_u-alice');
    assert.equal(bobTBody.item.createdByUid, 'u-bob');
    assert.equal(
      (await fetch(`${baseUrl}/api/account/members`, { method: 'POST', headers: bobH, body: JSON.stringify({ email: 'z@shop.test', role: 'viewer' }) })).status,
      403
    );

    // Organization public profile & slug RBAC / validation / collision
    assert.equal(
      (await fetch(`${baseUrl}/api/account/organization`, { method: 'PATCH', headers: bobH, body: JSON.stringify({ slug: 'bob-hijack' }) })).status,
      403
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/account/organization`, { method: 'PATCH', headers: carolH, body: JSON.stringify({ slug: 'carol-hijack' }) })).status,
      403
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/account/organization`, { method: 'PATCH', headers: aliceH, body: JSON.stringify({ slug: 'admin' }) })).status,
      400
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/account/organization`, { method: 'PATCH', headers: aliceH, body: JSON.stringify({ name: 'alice@shop.test' }) })).status,
      400
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/account/organization`, { method: 'PATCH', headers: aliceH, body: JSON.stringify({ listed: true }) })).status,
      400
    );
    const aliceOrgRes = await fetch(`${baseUrl}/api/account/organization`, {
      method: 'PATCH',
      headers: aliceH,
      body: JSON.stringify({ name: 'Alice Games', slug: 'alice-games', listed: true, zoneCode: 'ES-28' }),
    });
    assert.equal(aliceOrgRes.status, 200);
    // Bob cannot steal Alice's slug
    const ownBobH = { Authorization: 'Bearer tok-bob', 'Content-Type': 'application/json' };
    assert.equal(
      (await fetch(`${baseUrl}/api/account/organization`, { method: 'PATCH', headers: ownBobH, body: JSON.stringify({ name: 'Bob Games', slug: 'alice-games', listed: true }) })).status,
      409
    );
    // Alice renames slug -> releases 'alice-games' so Bob can claim it
    assert.equal(
      (await fetch(`${baseUrl}/api/account/organization`, { method: 'PATCH', headers: aliceH, body: JSON.stringify({ slug: 'alice-store-es' }) })).status,
      200
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/account/organization`, { method: 'PATCH', headers: ownBobH, body: JSON.stringify({ name: 'Bob Games', slug: 'alice-games', listed: true }) })).status,
      200
    );

    // Admin sees Alice's aggregated usage including Bob's added tournament and IAM collaborators
    const ownerH = { Authorization: 'Bearer tok-owner', 'Content-Type': 'application/json' };
    const usersRes = await (await fetch(`${baseUrl}/api/admin/users`, { headers: ownerH })).json();
    const aliceStats = usersRes.users.find((u) => u.uid === 'u-alice');
    assert.ok(aliceStats);
    assert.equal(aliceStats.tournamentsCount, 2);
    assert.equal(aliceStats.totalPlayers, 28);
    assert.equal(aliceStats.totalPrizeMarketVolume, 200);
    assert.equal(aliceStats.totalRevenue, 360);
    assert.equal(aliceStats.membersCount, 2);

    // Admin updates Alice's plan metadata (writes billing.planTier on owner org)
    const metaRes = await fetch(`${baseUrl}/api/admin/users/u-alice`, {
      method: 'PATCH',
      headers: ownerH,
      body: JSON.stringify({ planTier: 'pro', status: 'review', adminNote: 'Alta actividad' }),
    });
    assert.equal(metaRes.status, 200);
    assert.equal(store.organizations.get('org_u-alice').billing.planTier, 'pro');

    // Alice revokes Bob -> immediate 403
    assert.equal((await fetch(`${baseUrl}/api/account/members/${bobMemberId}`, { method: 'DELETE', headers: aliceH })).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/tournaments`, { headers: bobH })).status, 403);
  });

  it('bootstrap-admin CLI supports --dry-run without hardcoded emails', () => {
    const out = execFileSync('node', ['scripts/bootstrap-admin.mjs', '--email=first@owner.test', '--role=owner', '--dry-run'], {
      encoding: 'utf8',
    });
    const parsed = JSON.parse(out);
    assert.equal(parsed.dryRun, true);
    assert.equal(parsed.adminUser.email, 'first@owner.test');
    assert.equal(parsed.adminUser.role, 'owner');
  });

  it('rejects invalid IAM/service/meta payloads with 400 and enforces suspended user write blocks', async () => {
    const ownerH = { Authorization: 'Bearer tok-owner', 'Content-Type': 'application/json' };
    const aliceH = { Authorization: 'Bearer tok-alice', 'Content-Type': 'application/json' };

    // Invalid roles rejected instead of silently coerced to viewer
    assert.equal(
      (await fetch(`${baseUrl}/api/account/members`, { method: 'POST', headers: aliceH, body: JSON.stringify({ email: 'x@shop.test', role: 'superadmin' }) })).status,
      400
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/iam`, { method: 'POST', headers: ownerH, body: JSON.stringify({ email: 'x@company.test', role: 'root' }) })).status,
      400
    );

    // Invalid custom service URL or negative cost rejected with 400
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/services`, { method: 'POST', headers: ownerH, body: JSON.stringify({ name: 'Bad URL', consoleUrl: 'http://insecure.test' }) })).status,
      400
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/services`, { method: 'POST', headers: ownerH, body: JSON.stringify({ name: 'Neg Cost', monthlyCostUsd: -5 }) })).status,
      400
    );

    // Invalid planTier or status rejected with 400
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/users/u-alice`, { method: 'PATCH', headers: ownerH, body: JSON.stringify({ planTier: 'platinum' }) })).status,
      400
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/users/u-alice`, { method: 'PATCH', headers: ownerH, body: JSON.stringify({ status: 'bogus' }) })).status,
      400
    );

    // Suspending Alice blocks writes while keeping admin portal usable
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/users/u-alice`, { method: 'PATCH', headers: ownerH, body: JSON.stringify({ status: 'suspended' }) })).status,
      200
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/tournaments`, { method: 'POST', headers: aliceH, body: JSON.stringify({ name: 'Blocked' }) })).status,
      403
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/account/members`, { method: 'POST', headers: aliceH, body: JSON.stringify({ email: 'new@shop.test', role: 'viewer' }) })).status,
      403
    );
    // Restore active
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/users/u-alice`, { method: 'PATCH', headers: ownerH, body: JSON.stringify({ status: 'active' }) })).status,
      200
    );

    // Main app checks deleteHistoryItem result before showing success toast
    const appJs = fs.readFileSync('public/app.js', 'utf8');
    assert.ok(appJs.includes('const res = await deleteHistoryItem(itemId);'));
    assert.ok(appJs.includes('if (!res || !res.ok)'));

    // Collaborator Bob adding tournament must NOT overwrite Alice's owner email
    const usersRes = await (await fetch(`${baseUrl}/api/admin/users`, { headers: ownerH })).json();
    const alice = usersRes.users.find((u) => u.uid === 'u-alice');
    assert.equal(alice.email, 'alice@shop.test');
  });

  it('deletes orphan Firebase Auth user on unauthorized /admin login and preserves existing app users', async () => {
    const ownerH = { Authorization: 'Bearer tok-owner' };
    store.deletedAuthUids.length = 0;

    // 1. Existing app user (Alice has profile & tournaments) must NOT be deleted
    const aliceRes = await fetch(`${baseUrl}/api/admin/me`, {
      headers: { Authorization: 'Bearer tok-alice' },
    });
    assert.equal(aliceRes.status, 403);
    assert.equal((await aliceRes.json()).code, 'not_in_allowlist');
    assert.equal(store.deletedAuthUids.includes('u-alice'), false);

    // 2. Existing user who only has a collaborator record must NOT be deleted
    await store.addOrganizationMember('org_u-member-only', {
      email: 'helper@shop.test',
      role: 'viewer',
      invitedBy: 'teamowner@shop.test',
      ownerUid: 'u-member-only',
    });
    const memberOwnerRes = await fetch(`${baseUrl}/api/admin/me`, {
      headers: { Authorization: 'Bearer tok-member-only' },
    });
    assert.equal(memberOwnerRes.status, 403);
    assert.equal(store.deletedAuthUids.includes('u-member-only'), false);

    // 3. Collaborator invited to another user's workspace (no own profile/tournaments) must NOT be deleted
    const carolRes = await fetch(`${baseUrl}/api/admin/me`, {
      headers: { Authorization: 'Bearer tok-carol' },
    });
    assert.equal(carolRes.status, 403);
    assert.equal(store.deletedAuthUids.includes('u-carol'), false);

    // 4. Pre-existing Auth account (creationTime !== lastSignInTime) must NOT be deleted
    store.authMetadataByUid.set('u-old-auth', {
      creationTime: '2026-10-01T10:00:00.000Z',
      lastSignInTime: '2026-12-29T10:00:00.000Z',
    });
    const oldAuthRes = await fetch(`${baseUrl}/api/admin/me`, {
      headers: { Authorization: 'Bearer tok-old-auth' },
    });
    assert.equal(oldAuthRes.status, 403);
    assert.equal(store.deletedAuthUids.includes('u-old-auth'), false);

    // 5. Non-Google / unverified attempts do NOT trigger orphan deletion
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/me`, { headers: { Authorization: 'Bearer tok-owner-password' } })).status,
      403
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/admin/me`, { headers: { Authorization: 'Bearer tok-unverified' } })).status,
      403
    );
    assert.equal(store.deletedAuthUids.length, 0);

    // 6. Auth deleteUser failure still returns 403 and records orphanCleanupReason in audit log
    store.setForceOrphanDeleteError('auth/insufficient-permission');
    const permFailRes = await fetch(`${baseUrl}/api/admin/me`, {
      headers: { Authorization: 'Bearer tok-delete-fail' },
    });
    assert.equal(permFailRes.status, 403);
    store.setForceOrphanDeleteError('');

    // 7. Brand-new unauthorized Google user (no profile, tournaments, members, or shared workspace) MUST be deleted
    const strangerRes = await fetch(`${baseUrl}/api/admin/me`, {
      headers: { Authorization: 'Bearer tok-stranger' },
    });
    assert.equal(strangerRes.status, 403);
    assert.equal((await strangerRes.json()).code, 'not_in_allowlist');
    assert.deepEqual(store.deletedAuthUids, ['u-stranger']);

    // Verify audit log records deletedOrphanAuthUser: true only for orphan and orphanCleanupReason on failure
    const audit = await (await fetch(`${baseUrl}/api/admin/audit?limit=30`, { headers: ownerH })).json();
    const strangerLog = audit.logs.find((l) => l.action === 'admin.login_denied' && l.actorEmail === 'stranger@gmail.test');
    const aliceLog = audit.logs.find((l) => l.action === 'admin.login_denied' && l.actorEmail === 'alice@shop.test');
    const carolLog = audit.logs.find((l) => l.action === 'admin.login_denied' && l.actorEmail === 'carol@shop.test');
    const permFailLog = audit.logs.find((l) => l.action === 'admin.login_denied' && l.actorEmail === 'permfail@gmail.test');
    assert.ok(strangerLog);
    assert.equal(strangerLog.details.deletedOrphanAuthUser, true);
    assert.ok(aliceLog);
    assert.equal(aliceLog.details.deletedOrphanAuthUser, undefined);
    assert.ok(carolLog);
    assert.equal(carolLog.details.deletedOrphanAuthUser, undefined);
    assert.ok(permFailLog);
    assert.equal(permFailLog.details.orphanCleanupReason, 'auth/insufficient-permission');

    // Verify Admin UI includes auto-refresh, last-updated indicator, currency selector, and stale-fetch guard
    const adminHtml = fs.readFileSync('public/admin/index.html', 'utf8');
    const adminJs = fs.readFileSync('public/admin/admin.js', 'utf8');
    assert.ok(adminHtml.includes('id="admin-last-updated"'));
    assert.ok(adminHtml.includes('id="btn-admin-autorefresh"'));
    assert.ok(adminHtml.includes('id="svc-currency"'));
    assert.ok(adminHtml.includes('<option value="EUR">'));
    assert.ok(adminHtml.includes('<option value="USD">'));
    assert.ok(adminJs.includes('document.hidden'));
    assert.ok(adminJs.includes('AUTO_REFRESH_INTERVAL_MS = 30_000'));
    assert.ok(adminJs.includes("method: isEditing ? 'PUT' : 'POST'"));
    assert.ok(adminJs.includes('let refreshSeq = 0;'));
    assert.ok(adminJs.includes('const costVal = formatTotalsByCurrency('));
  });

  it('prevents last active Firestore owner from self-demoting via POST /api/admin/iam', async () => {
    const soloStore = createMockAdminIamStore();
    await soloStore.upsertAdminUser({ email: 'solo@company.test', role: 'owner', addedBy: 'cli' });
    const origVerify = soloStore.verifyIdToken;
    soloStore.verifyIdToken = async (tok) => {
      if (tok === 'tok-solo') {
        return { uid: 'u-solo', email: 'solo@company.test', email_verified: true, name: 'Solo Owner', firebase: { sign_in_provider: 'google.com' } };
      }
      return origVerify(tok);
    };
    const soloApp = await createAppServer({
      store: soloStore,
      authRequired: true,
      rateLimitMax: 50,
      env: { ...process.env, ADMIN_OWNER_EMAILS: '' },
      adminTokenProvider: async () => '',
    });
    await new Promise((resolve) => soloApp.server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${soloApp.server.address().port}`;
    try {
      const h = { Authorization: 'Bearer tok-solo', 'Content-Type': 'application/json' };
      const res = await fetch(`${url}/api/admin/iam`, {
        method: 'POST',
        headers: h,
        body: JSON.stringify({ email: 'solo@company.test', role: 'viewer' }),
      });
      assert.equal(res.status, 400);
      const me = await (await fetch(`${url}/api/admin/me`, { headers: h })).json();
      assert.equal(me.admin.role, 'owner');
    } finally {
      await soloApp.close();
    }
  });
});
