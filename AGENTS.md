# TopCut (tournament-calc) — Reglas del Proyecto

## Persistencia y Firebase (Firestore v2)
- Producción corre en Cloud Run (`topcut`, región `europe-southwest1`, proyecto `tournament-calc-mtg`) exclusivamente sobre **Cloud Firestore** (sin MongoDB ni fallback de persistencia en `localStorage`; el simulador sin sesión no persiste datos).
- Toda la persistencia usa **Cloud Firestore** vía `firebase-admin` desde el backend (`server.mjs`, `db/firestore.mjs`, `db/firestore/*.mjs`). `firestore.rules` mantiene `allow read, write: if false;` para clientes e índices compuestos en `firestore.indexes.json`.
- Colecciones raíz y subcolecciones (máximo 1 nivel):
  - `users/{uid}`: identidad, preferencias y `adminMeta` (estado/notas).
  - `players/{uid}`: perfil de participante (portal futuro `/play`).
  - `organizations/{orgId}`: entidad de negocio (`store` | `club` | `organizer`), `ownerUid`, `billing.planTier`, directorio opt-in (`listed: false` por defecto, nunca usa email como `name`), `slug` público y `defaultPublicVisibility`.
  - `organizationSlugs/{slug}`: reserva única de slug público → `organizationId` (evita exponer `org_${uid}`, `ownerUid`, `ownerEmail` o `billing` en vistas públicas).
  - `memberships/{orgId}_{uid}`: relación N:M activa usuario ↔ organización y rol (`owner` | `editor` | `viewer`).
  - `invitations/{orgId}_{emailDocId}`: invitaciones pendientes por email (se materializan al acceder con email verificado).
  - `tournaments/{tournamentId}`: evento operativo/público únicamente (`status`: `draft` | `published` | `in_progress` | `closed`, `currentRound`, `organizationSlug`, `organizationListed`, `publicPrizes`, `publicVisibility`, `eloStats`). **Nunca** contiene margen, costes, stock parado, `config`, `metrics` ni notas internas. `toPublicTournamentView` tampoco expone `organizationId` ni `actualPlayers`.
  - `organizations/{orgId}/tournamentFinancials/{tournamentId}`: contabilidad privada de la tienda (mismo `tournamentId` que el evento).
  - `organizations/{orgId}/stats/{period}` y `platformStats/{period}`: agregados precomputados (`all`, `YYYY-MM`).
  - `adminUsers/{emailDocId}`, `adminAuditLogs/{logId}`, `adminServices/{serviceId}`.
- La cabecera de selección de organización compartida es `X-Organization-Id`.

## Dominio e Interfaz
- Formatos soportados: `commander` (mesas de 4 jugadores), construido `1v1` (`modern`, `standard`, `pioneer`, `pauper`, `legacy`, `vintage`, `premodern`, `other`) y limitado/sellado `1v1` (`draft`, `sealed`, `prerelease` con coste de material por jugador). Mantener retrocompatibilidad con plantillas existentes de Commander.
- Módulos futuros (`Inventario`, `Torneos en tu zona`, `Ligas`) se exponen como vistas `*-beta` sin lógica de backend hasta su fase correspondiente.
- Contratos UI verificados por `test/calc.test.mjs`: no introducir `% margen`, `eldar` ni `<input type="date">` en `public/*`; preservar las llamadas `buildCreditPrizeItems(..., effectivePlayers)` y la limpieza de `fromSimulator` en modo `fixed-prizes`.

## Verificación
- Ejecutar siempre antes de cerrar cambios: `npm test` (ejecuta `node --test test/*.test.mjs`, con stores en memoria sin dependencias externas).
