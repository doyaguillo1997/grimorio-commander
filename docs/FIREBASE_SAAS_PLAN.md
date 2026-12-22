# Plan de Arquitectura: Migración a Firebase, Inteligencia por Zonas y SaaS Pro (Stripe)

Documento de referencia para evolucionar **Calculadora de Torneos MTG** desde la arquitectura actual (web estática + app macOS `WKWebView` + API local) hacia una plataforma **Local-First, 100 % transparente para el tendero**, con sincronización en la nube sobre **Firebase**, benchmarks regionales y suscripción **Plan Pro** con registro y pasarela de pago.

---

## 1. Principios de Diseño

1. **Transparencia total (0 fricción técnica)**:
   - El tendero abre `TournamentCalc.app` o la web y trabaja al instante, sin instalar bases de datos, sin abrir la terminal, sin ver estados técnicos (*"MongoDB desconectado"*) y sin avisos del cortafuegos de macOS.
2. **Offline-First real**:
   - Todas las lecturas y escrituras ocurren primero contra caché persistente en disco (`IndexedDB` con `persistentLocalCache` de Firestore + respaldo nativo opcional en `~/Library/Application Support/TournamentCalc/`). Si la tienda pierde conexión a mitad del torneo, nada falla ni se bloquea; sincroniza en silencio al recuperar red.
3. **Compatibilidad con GitHub Pages y `TournamentCalc.app`**:
   - Sin servidor intermedio obligatorio para el CRUD diario: el SDK modular ESM de Firebase funciona directamente desde `public/` en GitHub Pages y desde `app://local/` dentro del `WKWebView` de macOS.
4. **Progresión sin pérdida de datos (`Anónimo → Registrado → Pro`)**:
   - El usuario empieza sin registro; cuando decide crear cuenta o pagar el Plan Pro, su identidad anónima se vincula (`account linking`) conservando íntegro su historial previo.

---

## 2. Arquitectura Objetivo

```
┌────────────────────────────────────────────────────────┐
│ Cliente: Web (GitHub Pages) y macOS .app (WKWebView)   │
│  • UI: Diseñador · Historial · Insights · Benchmarks   │
│  • Auth: Anonymous Auth ──(upgrade)──▶ Google / Email  │
│  • Datos: Firestore SDK + persistentLocalCache()       │
└───────────────┬───────────────────────────┬────────────┘
                │ Sync silencioso HTTPS     │ Abrir Checkout / Portal
                ▼                           ▼
┌───────────────────────────────┐   ┌────────────────────────────────┐
│ Firebase (Serverless)         │   │ Stripe Billing + Stripe Tax    │
│  • Authentication             │   │  • Checkout (Tarjeta/ApplePay) │
│  • Cloud Firestore + Rules    │◀──┤  • Customer Portal (Facturas)  │
│  • Cloud Functions v2 (cron   │   │  • IVA / NIF B2B automático    │
│    benchmarks + webhooks)     │   └────────────────────────────────┘
└───────────────┬───────────────┘
                │ Extensión oficial
                ▼
┌───────────────────────────────┐
│ BigQuery (Analítica Global)   │
│  • Elasticidad precio/formato │
│  • Costes reales vs Scryfall  │
└───────────────────────────────┘
```

---

## 3. Modelo de Identidad, Cuentas y Planes

### Ciclo de vida del usuario
1. **Nivel 0 — Uso inmediato (Anónimo)**:
   - En el primer arranque se ejecuta `signInAnonymously(auth)` en segundo plano.
   - Se crea automáticamente `stores/{storeId}` (inicialmente `storeId = uid`) con `planTier: "free"`.
2. **Nivel 1 — Cuenta Registrada (Gratis con backup multi-sesión)**:
   - El tendero pulsa *"Guardar mi tienda en la nube / Iniciar sesión"*.
   - Se usa `linkWithPopup` (Google / Apple) o `linkWithCredential` (Email + contraseña / enlace mágico).
   - **El `uid` y el `storeId` no cambian**: no hay que migrar documentos.
   - Si inicia sesión en un ordenador nuevo donde ya tenía una sesión anónima vacía, se ofrece fusionar los torneos locales pendientes antes de cambiar al `storeId` de su cuenta.
3. **Nivel 2 — Suscripción Plan Pro (Multi-empleado y BI avanzado)**:
   - Separar `users/{uid}` de `stores/{storeId}` permite que una tienda Pro invite empleados (`members: { uidOwner: "owner", uidStaff: "staff" }`) o sincronice el TPV del mostrador con el portátil del gerente.
   - Los permisos del plan (`planTier: "free" | "pro"`, `proUntil`) residen en campos protegidos de `stores/{storeId}` y en **Firebase Custom Claims**, actualizados **únicamente** desde Cloud Functions al recibir webhooks firmados de Stripe.

### Propuesta de empaquetado Free vs Pro

| Funcionalidad | Plan Free (Captación) | Plan Pro Tienda (Suscripción) |
| :--- | :--- | :--- |
| Diseñador, Scryfall, vales, sellado y sorteos de stock | Ilimitado | Ilimitado |
| Historial sincronizado e Insights básicos | Últimos 15–20 torneos / 90 días | Histórico ilimitado multi-año y comparativa anual |
| Dispositivos y empleados por tienda | 1 dispositivo (anónimo o cuenta básica) | Multi-dispositivo en tiempo real + roles `owner` / `staff` |
| Inteligencia regional (*Benchmarks de tu zona*) | Resumen básico de entrada media | Recomendador completo por zona: RTP óptimo, cartas tendencia y elasticidad de asistencia |
| Herramientas operativas LGS | Exportación JSON manual | Tablas escalables por tramos, importador CSV stock parado Cardmarket y monedero de vales de clientes |

---

## 4. Modelo de Datos en Cloud Firestore

### `users/{uid}`
Perfil mínimo de cuenta vinculada y tiendas a las que pertenece.
```json
{
  "email": "tienda@ejemplo.es",
  "displayName": "Comarca Games",
  "primaryStoreId": "store_abc123",
  "storeIds": ["store_abc123"],
  "createdAt": "2027-01-10T10:00:00Z"
}
```

### `stores/{storeId}`
Configuración de la tienda y estado de suscripción (campos de facturación bloqueados en escritura desde el cliente).
```json
{
  "name": "Comarca Games",
  "ownerUid": "uid_123",
  "members": {
    "uid_123": "owner"
  },
  "country": "ES",
  "postalPrefix": "28",
  "zoneCode": "ES-28",
  "currency": "eur",
  "defaultStoreMarginPct": 40,
  "telemetryOptIn": true,
  "plan": {
    "tier": "free",
    "status": "none",
    "stripeCustomerId": null,
    "stripeSubscriptionId": null,
    "currentPeriodEnd": null
  },
  "createdAt": "2027-01-10T10:00:00Z",
  "updatedAt": "2027-01-10T10:00:00Z"
}
```

### `stores/{storeId}/tournaments/{tournamentId}`
Documento completo de cada torneo celebrado (mismo contrato generado por `buildTournamentRecord` en `public/calc.mjs`).
```json
{
  "schemaVersion": 1,
  "name": "FNM Modern",
  "playedAt": "2027-01-15",
  "dayOfWeek": 5,
  "format": "modern",
  "eventType": "fnm",
  "currency": "eur",
  "zoneCode": "ES-28",
  "plannedPlayers": 16,
  "actualPlayers": 14,
  "tags": ["viernes", "sorteo"],
  "notes": "",
  "config": { "...": "snapshot reutilizable como plantilla" },
  "metrics": {
    "entryFee": 10,
    "actualRevenue": 140,
    "prizeCost": 72.5,
    "prizeMarket": 135,
    "netProfit": 57.5,
    "playerReturnPct": 96.4,
    "prizeLeverageRatio": 1.86,
    "feelGoodPct": 57.14,
    "deadStockLiquidatedCost": 12,
    "voucherReinvestedMarket": 30,
    "costMix": {}
  },
  "createdBy": "uid_123",
  "createdAt": "2027-01-15T22:10:00Z"
}
```

### `zone_benchmarks/{zone_format_period}` *(Solo lectura para clientes)*
Generada periódicamente por Cloud Functions (`onSchedule`, p. ej. cada noche) cruzando `collectionGroup('tournaments')` únicamente de tiendas con `telemetryOptIn == true`.
- Clave ejemplo: `ES-28_modern_90d` (y fallback nacional `ES_modern_90d`).
- **Regla de privacidad (`k-anonymity`)**: solo se publica el documento provincial si existen **al menos 5 tiendas distintas y >= 15 torneos** en la muestra; si no, la app muestra automáticamente el agregado nacional (`ES_modern_90d`). Así ninguna tienda puede deducir los números de un competidor cercano.
```json
{
  "zoneCode": "ES-28",
  "format": "modern",
  "windowDays": 90,
  "sampleStores": 12,
  "sampleTournaments": 84,
  "medianEntryFee": 10,
  "avgActualPlayers": 14.6,
  "avgPlayerReturnPct": 98.2,
  "avgFeelGoodPct": 52.0,
  "avgAcquisitionDiscountPct": 24.5,
  "raffleAdoptionPct": 68.0,
  "topPrizeCards": [
    { "name": "Orcish Bowmasters", "count": 11 },
    { "name": " Boseiju, Who Endures", "count": 9 }
  ],
  "updatedAt": "2027-01-16T03:00:00Z"
}
```

---

## 5. Reglas de Seguridad (`firestore.rules`) y RGPD

- **Aislamiento estricto entre tiendas**:
  - `stores/{storeId}` y sus subcolecciones (`tournaments`, `vouchers`) solo permiten `read` si `request.auth != null && request.auth.uid in resource.data.members.keys()`.
  - En `update` sobre `stores/{storeId}`, prohibir explícitamente modificar la clave `plan` (`!request.resource.data.diff(resource.data).affectedKeys().hasAny(['plan'])`), de forma que ningún cliente pueda auto-activarse el Plan Pro desde DevTools.
- **`zone_benchmarks`**:
  - `allow read: if request.auth != null;` (o restringir los campos detallados a `get(/databases/$(database)/documents/stores/$(storeId)).data.plan.tier == 'pro'`).
  - `allow write: if false;` (solo Admin SDK en Cloud Functions).
- **Firebase App Check**:
  - Activar reCAPTCHA Enterprise / DeviceCheck para evitar abuso automatizado de cuotas de escritura anónima.
- **Cumplimiento RGPD**:
  - No almacenar nombres, correos ni DCI/Wizards IDs de jugadores en la colección de torneos (solo conteos y estructura económica).
  - Pedir únicamente país y prefijo postal de 2 dígitos (`28`, `08`, `41`…) como *"Zona para comparativas de mercado"*, informando en Condiciones/Privacidad del uso estadístico agregado.

---

## 6. Pasarela de Pago (Stripe) y Facturación B2B

Para tiendas físicas (autónomos y sociedades), la facturación con NIF/IVA deducible es crítica para reducir el *churn*.

### Flujo técnico recomendado
1. **Alta en Plan Pro (`createCheckoutSession`)**:
   - Cloud Function HTTPS autenticada (`onCall`) recibe `{ storeId, priceId, successUrl, cancelUrl }`.
   - Verifica que `auth.uid` es `owner` de `storeId` y que la cuenta ya no es anónima (`token.firebase.sign_in_provider != 'anonymous'`; si aún es anónima, la UI pide primero vincular email/Google en 1 paso).
   - Crea o reutiliza `stripeCustomerId` con `tax_id_collection: { enabled: true }` (para NIF/CIF e IVA intracomunitario VIES) y **Stripe Tax** activo.
   - Devuelve la URL de **Stripe Checkout** (soporta tarjeta, Apple Pay, Google Pay y domiciliación SEPA).
2. **En `TournamentCalc.app` (macOS) vs Web**:
   - En macOS, `main.swift` ya intercepta URLs `https://` externas y las abre en el navegador predeterminado del sistema (`NSWorkspace.shared.open`).
   - Mientras el usuario completa el pago en Safari/Chrome, la `.app` escucha `onSnapshot(doc(db, 'stores', storeId))`. En cuanto Stripe dispara el webhook, la `.app` se desbloquea a **Pro en vivo** sin reiniciar ni pegar códigos.
   - *Nota de distribución Apple*: mientras la `.app` se distribuya por descarga directa (GitHub Releases / web propia notarizada con Developer ID), Stripe externo es 100 % válido y evita el 15–30 % de comisión. Si en el futuro se publicase en la **Mac App Store**, habría que revisar las directrices de Apple sobre *In-App Purchase* / SaaS multiplataforma.
3. **Gestión de suscripción y facturas (`createPortalSession`)**:
   - Un botón *"Gestionar suscripción y descargar facturas"* abre el **Stripe Customer Portal**, donde el tendero descarga sus facturas mensuales en PDF, cambia tarjeta, pasa de mensual a anual o cancela sin soporte manual.
4. **Webhooks (`stripeWebhook`)**:
   - Cloud Function v2 que verifica `stripe-signature` y procesa:
     - `checkout.session.completed`
     - `customer.subscription.updated`
     - `customer.subscription.deleted`
     - `invoice.payment_failed` (marca estado `past_due` y muestra aviso suave en la app).

---

## 7. Plan de Implementación por Fases

### Fase 1 — Capa de almacenamiento desacoplada y persistencia nativa en `.app`
- Refactorizar `public/storage.js` a un patrón adaptador (`StorageAdapter`: `list`, `save`, `remove`, `subscribe`, `getSyncStatus`) manteniendo intactas las vistas `Diseñador`, `Historial` e `Insights`.
- Añadir en `macos/main.swift` un `WKScriptMessageHandler` ligero (`nativeStorage`) que guarde el estado en `~/Library/Application Support/TournamentCalc/store.json` para que la `.app` tenga persistencia en disco nativa e indestructible sin depender de `localStorage` ni de `mongod`.
- Eliminar de la UI cualquier referencia técnica a motores de base de datos.

### Fase 2 — Firebase Auth Anónimo + Firestore Offline-First
- Crear proyecto Firebase (Auth + Firestore en región `eur3` / `europe-southwest1` Madrid).
- Integrar el SDK modular Web de Firebase en `public/firebase-adapter.js` con `initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) })`.
- Implementar `signInAnonymously` automático + migración transparente de cualquier torneo que el usuario tuviera previamente en `localStorage` / `Application Support`.
- Desplegar `firestore.rules` auditadas (con `firestore-rules-author`) e índices compuestos (`format + playedAt`).

### Fase 3 — Benchmarks por Zona y Telemetría Global
- Añadir selector opcional y no intrusivo de **País + Provincia / Prefijo postal** en ajustes de tienda.
- Desplegar Cloud Function programada (`aggregateZoneBenchmarks`) con filtro `k-anonymity >= 5` tiendas → colección `zone_benchmarks`.
- Activar la extensión **Stream Firestore to BigQuery** para análisis global de precios, descuentos reales de adquisición sobre Scryfall y formatos en crecimiento.
- Mostrar en `Diseñador` e `Insights` tarjetas comparativas (*"En tu zona: entrada media 10 €, RTP 97 %"*).

### Fase 4 — Registro de Cuenta, Multi-dispositivo y Plan Pro con Stripe
- Añadir flujo *"Conectar cuenta"* (`linkWithPopup` Google / Email) y gestión de perfil de tienda (`stores/{storeId}`).
- Desplegar Cloud Functions `createCheckoutSession`, `createPortalSession` y `stripeWebhook` con Stripe Checkout, Customer Portal y Stripe Tax (NIF/IVA).
- Implementar *feature gating* limpio para funciones Pro (histórico ilimitado, multi-empleado, importador de stock parado y libro de vales de clientes).
