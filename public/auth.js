const FIREBASE_SDK_VERSION = '11.6.0';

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

export function onAuthUserChanged(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function getCurrentUser() {
  return currentUser;
}

export async function getIdToken() {
  if (!currentUser) return '';
  try {
    return await currentUser.getIdToken();
  } catch {
    return '';
  }
}

export async function initFirebaseAuth(firebaseConfig) {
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
        appMod.getApps().length > 0
          ? appMod.getApp()
          : appMod.initializeApp(firebaseConfig);
      authInstance = authMod.getAuth(app);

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
      console.warn('[auth] No se pudo inicializar Firebase Auth:', err?.message || err);
      initPromise = null;
      return { enabled: false, error: err?.message || String(err) };
    }
  })();

  return initPromise;
}

export async function signInWithGoogle({ promptSelectAccount = false } = {}) {
  if (!authInstance || !authMod) throw new Error('Autenticación no disponible');
  const provider = new authMod.GoogleAuthProvider();
  if (promptSelectAccount && typeof provider.setCustomParameters === 'function') {
    provider.setCustomParameters({ prompt: 'select_account' });
  }
  const cred = await authMod.signInWithPopup(authInstance, provider);
  return cred.user;
}

export async function signInWithEmail(email, password) {
  if (!authInstance || !authMod) throw new Error('Autenticación no disponible');
  const cred = await authMod.signInWithEmailAndPassword(authInstance, email, password);
  return cred.user;
}

export async function registerWithEmail(email, password, displayName = '') {
  if (!authInstance || !authMod) throw new Error('Autenticación no disponible');
  const cred = await authMod.createUserWithEmailAndPassword(authInstance, email, password);
  if (displayName && displayName.trim() && authMod.updateProfile) {
    await authMod.updateProfile(cred.user, { displayName: displayName.trim() }).catch(() => {});
  }
  return cred.user;
}

export async function signOutUser() {
  if (!authInstance || !authMod) return;
  await authMod.signOut(authInstance);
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
