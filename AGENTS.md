# TopCut (tournament-calc) — Reglas del Proyecto

## Persistencia y Firebase
- Producción corre en Cloud Run (`tournament-calc`, región `europe-southwest1`, proyecto `tournament-calc-mtg`) con `STORE_BACKEND=firestore`.
- Toda la persistencia cloud usa **Cloud Firestore** (nunca Realtime Database) exclusivamente vía `firebase-admin` desde el backend (`server.mjs`, `db/firestore.mjs`). `firestore.rules` mantiene `allow read, write: if false;` para clientes.
- Colecciones gestionadas en servidor: `users/{uid}` y subcolección `users/{uid}/tournaments/{tournamentId}`.
- En local, `npm start` usa MongoDB/localStorage salvo que se pase `STORE_BACKEND=firestore`.

## Dominio e Interfaz
- Formatos soportados: `commander` (mesas de 4 jugadores), construido `1v1` (`modern`, `standard`, `pioneer`, `pauper`, `legacy`, `vintage`, `premodern`, `other`) y limitado/sellado `1v1` (`draft`, `sealed`, `prerelease` con coste de material por jugador). Mantener retrocompatibilidad con plantillas existentes de Commander.
- Módulos futuros (`Inventario`, `Torneos en tu zona`, `Ligas`) se exponen como vistas `*-beta` sin lógica de backend hasta su fase correspondiente.
- Contratos UI verificados por `test/calc.test.mjs`: no introducir `% margen`, `eldar` ni `<input type="date">` en `public/*`; preservar las llamadas `buildCreditPrizeItems(..., effectivePlayers)` y la limpieza de `fromSimulator` en modo `fixed-prizes`.

## Verificación
- Ejecutar siempre antes de cerrar cambios: `npm test` (ejecuta `node --test test/*.test.mjs`, sin dependencia de MongoDB local).
