import { initializeApp, applicationDefault, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { createUsersRepo } from './firestore/users.mjs';
import { createOrgsAndMembersRepo } from './firestore/orgs-and-members.mjs';
import { createStoresRepo } from './firestore/stores.mjs';
import { createTournamentsRepo } from './firestore/tournaments.mjs';
import { createRegistrationsRepo } from './firestore/registrations.mjs';
import { createAdminRepo } from './firestore/admin.mjs';

function ensureFirebaseApp(projectId) {
  const existing = getApps();
  if (existing.length > 0) return existing[0];
  const opts = {};
  if (projectId) opts.projectId = projectId;
  try {
    opts.credential = applicationDefault();
  } catch {
    // Allow implicit ADC resolution by GCP runtime.
  }
  return initializeApp(opts);
}

export function createFirestoreStore({ projectId } = {}) {
  const resolvedProjectId =
    projectId || process.env.GOOGLE_CLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || '';

  let db = null;
  let auth = null;
  let connected = false;

  const getDb = () => db;
  const getAuthInstance = () => auth;
  const isConnected = () => connected && Boolean(db);
  const assertConnected = () => {
    if (!isConnected()) throw new Error('Firestore no disponible');
  };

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

  async function connect() {
    return connectFirestore();
  }

  async function close() {
    connected = false;
    db = null;
    auth = null;
  }

  function getDbName() {
    return resolvedProjectId || 'firestore';
  }

  async function verifyIdToken(idToken) {
    if (!auth) throw new Error('Auth no inicializado');
    return auth.verifyIdToken(String(idToken), true);
  }

  const usersRepo = createUsersRepo({
    getDb,
    getAuth: getAuthInstance,
  });

  const orgsRepo = createOrgsAndMembersRepo({
    getDb,
    assertConnected,
  });

  const storesRepo = createStoresRepo({
    getDb,
    assertConnected,
    ensureDefaultOrganization: orgsRepo.ensureDefaultOrganization,
    getOrganization: orgsRepo.getOrganization,
    syncOrgSnapshotToTournaments: orgsRepo.syncOrgSnapshotToTournaments,
    setUserStoreLink: usersRepo.setUserStoreLink,
  });

  const tournamentsRepo = createTournamentsRepo({
    getDb,
    assertConnected,
    ensureDefaultOrganization: orgsRepo.ensureDefaultOrganization,
    getOrganization: orgsRepo.getOrganization,
    resolveListedOrganizationBySlug: orgsRepo.resolveListedOrganizationBySlug,
  });

  const registrationsRepo = createRegistrationsRepo({
    getDb,
    assertConnected,
    getOrganization: orgsRepo.getOrganization,
  });

  const adminRepo = createAdminRepo({
    getDb,
    getAuth: getAuthInstance,
    assertConnected,
    getUserDocRef: usersRepo.getUserDocRef,
    listOrganizationMembers: orgsRepo.listOrganizationMembers,
    fetchFinancialDocsByIds: tournamentsRepo.fetchFinancialDocsByIds,
  });

  return {
    backend: 'firestore',
    connect,
    connectFirestore,
    close,
    isConnected,
    getDbName,
    verifyIdToken,
    // Users
    getUserProfile: usersRepo.getUserProfile,
    upsertUserProfile: usersRepo.upsertUserProfile,
    setUserStoreLink: usersRepo.setUserStoreLink,
    getUserAdminStatus: usersRepo.getUserAdminStatus,
    deleteOrphanAuthUserIfNoAppData: usersRepo.deleteOrphanAuthUserIfNoAppData,
    // Organizations, memberships & invitations
    getOrganization: orgsRepo.getOrganization,
    ensureDefaultOrganization: orgsRepo.ensureDefaultOrganization,
    createOrganization: orgsRepo.createOrganization,
    updateOrganizationProfile: orgsRepo.updateOrganizationProfile,
    checkOrganizationSlugAvailability: orgsRepo.checkOrganizationSlugAvailability,
    suggestUniqueOrganizationSlug: orgsRepo.suggestUniqueOrganizationSlug,
    resolveListedOrganizationBySlug: orgsRepo.resolveListedOrganizationBySlug,
    getPublicOrganizationBySlug: orgsRepo.getPublicOrganizationBySlug,
    searchPublicOrganizations: orgsRepo.searchPublicOrganizations,
    materializeInvitationsForUser: orgsRepo.materializeInvitationsForUser,
    listOrganizationsForUser: orgsRepo.listOrganizationsForUser,
    getOrganizationAccess: orgsRepo.getOrganizationAccess,
    listOrganizationMembers: orgsRepo.listOrganizationMembers,
    addOrganizationMember: orgsRepo.addOrganizationMember,
    updateOrganizationMemberRole: orgsRepo.updateOrganizationMemberRole,
    removeOrganizationMember: orgsRepo.removeOrganizationMember,
    // Stores (decoupled Level 0 activation & Level 1 verification)
    getStoreById: storesRepo.getStoreById,
    getStoreByOrganizationId: storesRepo.getStoreByOrganizationId,
    activateStoreForOrganization: storesRepo.activateStoreForOrganization,
    updateStoreProfile: storesRepo.updateStoreProfile,
    getLatestVerificationRequestForStore: storesRepo.getLatestVerificationRequestForStore,
    requestGooglePhoneVerification: storesRepo.requestGooglePhoneVerification,
    requestDomainEmailVerification: storesRepo.requestDomainEmailVerification,
    confirmVerificationCode: storesRepo.confirmVerificationCode,
    startSocialDmVerification: storesRepo.startSocialDmVerification,
    submitSocialDmVerification: storesRepo.submitSocialDmVerification,
    listStoreVerificationRequests: storesRepo.listStoreVerificationRequests,
    decideStoreVerificationRequest: storesRepo.decideStoreVerificationRequest,
    // Tournaments (split event + private financials + lifecycle)
    listTournaments: tournamentsRepo.listTournaments,
    getTournamentById: tournamentsRepo.getTournamentById,
    getPublicTournamentById: tournamentsRepo.getPublicTournamentById,
    listPublicTournaments: tournamentsRepo.listPublicTournaments,
    insertTournament: tournamentsRepo.insertTournament,
    updateTournament: tournamentsRepo.updateTournament,
    updateTournamentStatus: tournamentsRepo.updateTournamentStatus,
    updateTournamentRules: tournamentsRepo.updateTournamentRules,
    updateTournamentPublicVisibility: tournamentsRepo.updateTournamentPublicVisibility,
    deleteTournament: tournamentsRepo.deleteTournament,
    aggregateOrganizationSummary: tournamentsRepo.aggregateOrganizationSummary,
    // Join codes, players, store links & registrations
    ensureTournamentJoinCode: registrationsRepo.ensureTournamentJoinCode,
    regenerateTournamentJoinCode: registrationsRepo.regenerateTournamentJoinCode,
    resolveTournamentByJoinCode: registrationsRepo.resolveTournamentByJoinCode,
    ensurePlayerProfile: registrationsRepo.ensurePlayerProfile,
    getPlayerProfile: registrationsRepo.getPlayerProfile,
    updatePlayerProfile: registrationsRepo.updatePlayerProfile,
    joinStoreForPlayer: registrationsRepo.joinStoreForPlayer,
    leaveStoreForPlayer: registrationsRepo.leaveStoreForPlayer,
    isPlayerLinkedToStore: registrationsRepo.isPlayerLinkedToStore,
    listPlayerStores: registrationsRepo.listPlayerStores,
    listStorePlayers: registrationsRepo.listStorePlayers,
    registerPlayerForTournament: registrationsRepo.registerPlayerForTournament,
    checkInPlayerForTournament: registrationsRepo.checkInPlayerForTournament,
    unregisterPlayerFromTournament: registrationsRepo.unregisterPlayerFromTournament,
    addStaffRegistration: registrationsRepo.addStaffRegistration,
    updateStaffRegistration: registrationsRepo.updateStaffRegistration,
    removeStaffRegistration: registrationsRepo.removeStaffRegistration,
    listTournamentRegistrations: registrationsRepo.listTournamentRegistrations,
    getPlayerRegistrationForTournament: registrationsRepo.getPlayerRegistrationForTournament,
    listPlayerRegistrations: registrationsRepo.listPlayerRegistrations,
    // Admin
    listAdminUsers: adminRepo.listAdminUsers,
    getAdminUserByEmail: adminRepo.getAdminUserByEmail,
    upsertAdminUser: adminRepo.upsertAdminUser,
    removeAdminUser: adminRepo.removeAdminUser,
    appendAdminAuditLog: adminRepo.appendAdminAuditLog,
    listAdminAuditLogs: adminRepo.listAdminAuditLogs,
    listAdminServices: adminRepo.listAdminServices,
    upsertAdminService: adminRepo.upsertAdminService,
    removeAdminService: adminRepo.removeAdminService,
    listAllUsersDataForAdmin: adminRepo.listAllUsersDataForAdmin,
    updateUserAdminMeta: adminRepo.updateUserAdminMeta,
  };
}
