import { emailToDocId } from '../../lib/admin-metrics.mjs';

export const USERS_COLLECTION = 'users';
export const PLAYERS_COLLECTION = 'players';
export const ORGANIZATIONS_COLLECTION = 'organizations';
export const STORES_COLLECTION = 'stores';
export const STORE_VERIFICATION_REQUESTS_COLLECTION = 'storeVerificationRequests';
export const ORGANIZATION_SLUGS_COLLECTION = 'organizationSlugs';
export const MEMBERSHIPS_COLLECTION = 'memberships';
export const INVITATIONS_COLLECTION = 'invitations';
export const TOURNAMENTS_COLLECTION = 'tournaments';
export const TOURNAMENT_JOIN_CODES_COLLECTION = 'tournamentJoinCodes';
export const REGISTRATIONS_COLLECTION = 'registrations';
export const STORE_PLAYERS_COLLECTION = 'storePlayers';
export const MATCHES_SUBCOLLECTION = 'matches';
export const STANDINGS_SNAPSHOTS_SUBCOLLECTION = 'standingsSnapshots';
export const LIVE_SUBCOLLECTION = 'live';
export const TOURNAMENT_FINANCIALS_SUBCOLLECTION = 'tournamentFinancials';
export const STATS_SUBCOLLECTION = 'stats';
export const PLATFORM_STATS_COLLECTION = 'platformStats';
export const ADMIN_USERS_COLLECTION = 'adminUsers';
export const ADMIN_AUDIT_COLLECTION = 'adminAuditLogs';
export const ADMIN_SERVICES_COLLECTION = 'adminServices';

export const ORGANIZATION_TYPES = Object.freeze(['store', 'club', 'organizer']);

export function normalizeDoc(id, data = {}) {
  return { id: String(id), ...data };
}

export function defaultOrgIdForUser(uid) {
  const clean = String(uid || '').trim();
  if (!clean) throw new Error('uid requerido');
  return clean.startsWith('org_') ? clean : `org_${clean}`;
}

export function defaultStoreIdForOrg(organizationId) {
  const clean = String(organizationId || '').trim().replace(/^org_/, '');
  if (!clean) throw new Error('organizationId requerido');
  return `st_${clean}`;
}

export function membershipDocId(organizationId, uid) {
  return `${String(organizationId || '').trim()}_${String(uid || '').trim()}`;
}

export function invitationDocId(organizationId, email) {
  return `${String(organizationId || '').trim()}_${emailToDocId(email)}`;
}

export function registrationDocId(tournamentId, participantId) {
  return `${String(tournamentId || '').trim()}_${String(participantId || '').trim()}`;
}

export function storePlayerDocId(organizationId, playerUid) {
  return `${String(organizationId || '').trim()}_${String(playerUid || '').trim()}`;
}
