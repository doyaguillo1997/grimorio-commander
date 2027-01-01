---
name: auth-login-boot-guard
description: >-
  Use this skill whenever creating or updating any web page, portal, or entry
  point that uses authentication/login (especially Firebase Auth / Google Sign-In
  on mobile) to prevent unauthenticated landing flashes on reload and mobile
  "missing initial state" popup errors.
---

# Auth Login & Zero-Flicker Boot Guard Pattern

Follow this exact pattern on every authenticated web portal (e.g., `/`, `/play`, `/admin`, or any new portal) so returning users never see a flash of the logged-out landing/login view and mobile Google Sign-In works reliably.

## 1. Scoped Auth Client & Mobile-Safe Google Sign-In

1. Create an isolated named Firebase Auth client via `createScopedAuthClient` from `/auth.js`:
   - For user-facing and mobile portals (e.g., `/`, `/play`), use `persistence: 'local'` (`browserLocalPersistence`) so sessions survive tab closures and iOS Safari ITP `sessionStorage` resets.
   - Reserve `persistence: 'session'` strictly for high-privilege desktop consoles that require session-only login (e.g., `/admin`).
2. Align `authDomain` on Firebase Hosting (`<projectId>.web.app` / `<projectId>.firebaseapp.com`) so the OAuth `/__/auth/handler` runs same-origin (`resolveSameOriginFirebaseConfig` in `public/auth.js`). This prevents iOS Safari / Chrome mobile storage partitioning errors (`missing initial state`).
3. Keep `signInWithPopup(authInstance, provider)` synchronous inside the click handler turn (no `await` before calling it) to preserve mobile popup permission, and guard it with a single-flight mutex (`googleSignInPromise`) so double-taps cannot spawn competing popups.
4. Keep the login button disabled (`Conectando…`) until `initFirebaseAuth` resolves, and disabled (`Abriendo Google…`) while sign-in is in flight.
5. Map `auth/cancelled-popup-request`, `auth/popup-blocked`, and `auth/missing-initial-state` / `auth/web-storage-unsupported` to actionable Spanish messages via `formatAuthError`.

## 2. Pre-Paint `<head>` Boot Guard (CSP-Safe)

Create an external synchronous script (e.g., `public/<portal>/boot-guard.js` — never an inline `<script>`, preserving strict CSP) and load it in `<head>` **before** body content paints:

```html
<link rel="preconnect" href="https://www.gstatic.com" crossorigin />
<script src="/<portal>/boot-guard.js"></script>
```

The script applies the saved theme and sets `document.documentElement.dataset.authBoot = 'pending'` if the portal's session hint exists in `localStorage`:

```js
(function () {
  try {
    var theme = localStorage.getItem('commander-calc-theme');
    if (theme === 'space-marines' || theme === 'light') {
      document.documentElement.dataset.theme = 'space-marines';
    }
    if (localStorage.getItem('topcut:<portal>-had-session') === '1') {
      document.documentElement.dataset.authBoot = 'pending';
    }
  } catch {
    // Ignore storage errors (private mode / restricted context)
  }
})();
```

## 3. Pre-Paint CSS & Boot Loader Markup

1. Place a lightweight boot loader element (`#<portal>-boot-loader`, `.hidden` by default) right before the unauthenticated gate/landing element.
2. Hide the gate/landing and display the loader purely via CSS while `data-auth-boot="pending"` is set:

```css
:root[data-auth-boot="pending"] #<portal>-gate,
:root[data-auth-boot="pending"] #<portal>-nav-guest {
  display: none !important;
}

:root[data-auth-boot="pending"] #<portal>-boot-loader {
  display: grid !important; /* or flex */
}
```

## 4. Parallel Config Cache + Last-View Restoration

1. Cache `/api/config` in `localStorage` under `'topcut:public-config:v1'`. On boot, initialize Firebase immediately from cache if present while refreshing `/api/config` in parallel.
2. Track two lightweight non-sensitive hints in `localStorage`:
   - `topcut:<portal>-had-session` (`'1'` when verified signed-in; removed on sign-out or `401`/`403`).
   - `topcut:<portal>-last-tab` (or `last-view`), validated against a strict allowlist of restorable tabs/views; cleared on sign-out or denied access.
3. Call `finishAuthBoot()` (`delete document.documentElement.dataset.authBoot`) **strictly after** swapping DOM visibility:
   - On verified session (`200` from `/api/<portal>/me`): set session hint `'1'`, restore last tab, call `showShell(user)` synchronously, **then** call `finishAuthBoot()`, and fetch secondary data in the background.
   - On signed-out or denied session: clear session hint & last tab, call `showGate()` (with error message if denied), **then** call `finishAuthBoot()`.
4. Add an 8-second fail-safe timer calling `finishAuthBoot()` if auth initialization never settles, so the loader can never hang forever.
5. On explicit logout, clear session hint, last tab, and any in-memory user data before calling `signOutUser()`.

## 5. Verification Checklist

- [ ] Reloading while signed in shows the boot loader briefly and enters the authenticated shell directly with zero flash of the login gate/landing.
- [ ] Signing out or loading with no saved session displays the login gate immediately without hanging on the loader.
- [ ] Double-tapping the Google login button on mobile triggers only one popup request.
- [ ] Zero inline `<script>` tags in HTML (`script-src 'self'` CSP remains intact).
- [ ] `npm test` passes, including static serving of `boot-guard.js` when `SERVICE_MODULES` is restricted to the target portal.
