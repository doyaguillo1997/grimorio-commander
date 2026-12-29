const FIREBASE_SDK_VERSION = '11.6.0';

/**
 * Creates an isolated Firebase Auth client backed by a named Firebase App and
 * explicit storage persistence so separate portals do not share or clobber
 * each other's browser session.
 */
export function createScopedAuthClient({ appName = 'topcut-store', persistence = 'local' } = {}) {
  const resolvedAppName = String(appName || '').trim() || 'topcut-store';
  const resolvedPersistence = persistence === 'session' ? 'session' : 'local';

  let authInstance = null;
  let authMod = null;
  let currentUser = null;
  let initPromise = null;
  const listeners = new Set();

  function notify() {
    for (const cb of listeners) {
      try {
        cb(currentUser);
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  function onAuthUserChanged(cb) {
    listeners.add(cb);
    return () => listeners.delete(cb);
  }

  function getCurrentUser() {
    return currentUser;
  }

  async function getIdToken() {
    if (!currentUser) return '';
    try {
      return await currentUser.getIdToken();
    } catch {
      return '';
    }
  }

  async function initFirebaseAuth(firebaseConfig) {
    if (!firebaseConfig || !firebaseConfig.apiKey || !firebaseConfig.projectId) {
      return { enabled: false };
    }
    if (initPromise) return initPromise;

    initPromise = (async () => {
      try {
        const appMod = await import(
          `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`
        );
        authMod = await import(
          `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-auth.js`
        );

        const app =
          appMod.getApps().find((a) => a.name === resolvedAppName) ||
          appMod.initializeApp(firebaseConfig, resolvedAppName);
        authInstance = authMod.getAuth(app);

        if (typeof authMod.setPersistence === 'function') {
          const targetPersistence =
            resolvedPersistence === 'session'
              ? authMod.browserSessionPersistence
              : authMod.browserLocalPersistence;
          if (targetPersistence) {
            await authMod.setPersistence(authInstance, targetPersistence).catch((err) => {
              console.warn(
                `[auth:${resolvedAppName}] No se pudo aplicar persistencia '${resolvedPersistence}':`,
                err?.message || err
              );
            });
          }
        }

        await new Promise((resolve) => {
          let resolved = false;
          authMod.onAuthStateChanged(authInstance, (user) => {
            currentUser = user || null;
            notify();
            if (!resolved) {
              resolved = true;
              resolve();
            }
          });
        });

        return { enabled: true };
      } catch (err) {
        console.warn(`[auth:${resolvedAppName}] No se pudo inicializar Firebase Auth:`, err?.message || err);
        authInstance = null;
        authMod = null;
        initPromise = null;
        return { enabled: false, error: err?.message || String(err) };
      }
    })();

    return initPromise;
  }

  async function signInWithGoogle({ promptSelectAccount = false } = {}) {
    if (!authInstance || !authMod) throw new Error('Autenticación no disponible');
    const provider = new authMod.GoogleAuthProvider();
    if (promptSelectAccount && typeof provider.setCustomParameters === 'function') {
      provider.setCustomParameters({ prompt: 'select_account' });
    }
    const cred = await authMod.signInWithPopup(authInstance, provider);
    return cred.user;
  }

  async function signInWithEmail(email, password) {
    if (!authInstance || !authMod) throw new Error('Autenticación no disponible');
    const cred = await authMod.signInWithEmailAndPassword(authInstance, email, password);
    return cred.user;
  }

  async function registerWithEmail(email, password, displayName = '') {
    if (!authInstance || !authMod) throw new Error('Autenticación no disponible');
    const cred = await authMod.createUserWithEmailAndPassword(authInstance, email, password);
    if (displayName && displayName.trim() && authMod.updateProfile) {
      await authMod.updateProfile(cred.user, { displayName: displayName.trim() }).catch(() => {});
    }
    return cred.user;
  }

  async function signOutUser() {
    if (!authInstance || !authMod) return;
    await authMod.signOut(authInstance);
  }

  return {
    appName: resolvedAppName,
    persistence: resolvedPersistence,
    onAuthUserChanged,
    getCurrentUser,
    getIdToken,
    initFirebaseAuth,
    signInWithGoogle,
    signInWithEmail,
    registerWithEmail,
    signOutUser,
    formatAuthError,
  };
}

const defaultStoreAuth = createScopedAuthClient({ appName: 'topcut-store', persistence: 'local' });

export function onAuthUserChanged(cb) {
  return defaultStoreAuth.onAuthUserChanged(cb);
}

export function getCurrentUser() {
  return defaultStoreAuth.getCurrentUser();
}

export function getIdToken() {
  return defaultStoreAuth.getIdToken();
}

export async function initFirebaseAuth(firebaseConfig) {
  return defaultStoreAuth.initFirebaseAuth(firebaseConfig);
}

export async function signInWithGoogle(options) {
  return defaultStoreAuth.signInWithGoogle(options);
}

export async function signInWithEmail(email, password) {
  return defaultStoreAuth.signInWithEmail(email, password);
}

export async function registerWithEmail(email, password, displayName = '') {
  return defaultStoreAuth.registerWithEmail(email, password, displayName);
}

export async function signOutUser() {
  return defaultStoreAuth.signOutUser();
}

export function formatAuthError(err) {
  const code = err?.code || '';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
    return 'Email o contraseña incorrectos.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'Ya existe una cuenta con ese email.';
  }
  if (code === 'auth/weak-password') {
    return 'La contraseña debe tener al menos 6 caracteres.';
  }
  if (code === 'auth/invalid-email') {
    return 'El formato del email no es válido.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'No se pudo completar el acceso desde este dominio.';
  }
  if (code === 'auth/popup-closed-by-user') {
    return 'Inicio de sesión cancelado.';
  }
  return err?.message || 'Error al iniciar sesión.';
}
