<div align="center">
  <img src="public/favicon.svg" alt="TopCut Logo" width="76" height="76" />
  <h1>TopCut</h1>
  <p><strong>Planificación, diseño de premios y rentabilidad real para torneos de Magic: The Gathering</strong></p>

  <p>
    <img src="https://img.shields.io/badge/Node.js-%E2%89%A522-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 22+" />
    <img src="https://img.shields.io/badge/Cloud%20Run-europe--southwest1-4285F4?style=flat-square&logo=googlecloud&logoColor=white" alt="Google Cloud Run" />
    <img src="https://img.shields.io/badge/Firestore-Server--Only-FFCA28?style=flat-square&logo=firebase&logoColor=black" alt="Cloud Firestore" />
    <img src="https://img.shields.io/badge/Tests-50%2F50%20passing-10B981?style=flat-square" alt="50 tests passing" />
    <img src="https://img.shields.io/badge/MTG-Commander%20%7C%201v1%20%7C%20Limitado-E11D48?style=flat-square" alt="Formatos MTG" />
  </p>

  <p>
    <a href="#-objetivo">Objetivo</a> ·
    <a href="#-capturas-de-la-aplicación">Capturas</a> ·
    <a href="#-funcionalidades-principales">Funcionalidades</a> ·
    <a href="#-arquitectura-y-portales">Arquitectura</a> ·
    <a href="#-desarrollo-local">Desarrollo local</a> ·
    <a href="#-despliegue">Despliegue</a>
  </p>
</div>

---

## 🎯 Objetivo

Organizar un torneo de **Magic: The Gathering** rentable y atractivo para la comunidad suele convertirse en un equilibrio difícil entre dos cifras que rara vez coinciden: **lo que percibe el jugador en premios (PVP)** y **lo que realmente le cuesta a la tienda (coste de adquisición, márgenes de vales, material sellado y gastos fijos)**.

**TopCut** nace para resolver ese problema de extremo a extremo:

- **Decidir antes de anunciar**: calcula en segundos la entrada ideal, el punto de equilibrio (*break-even*) y el beneficio neto real antes de publicar el evento.
- **Maximizar el valor percibido sin regalar margen**: diferencia entre valor de mercado (PVP) y coste real en cartas sueltas, vales de tienda, material sellado y sorteos de stock parado.
- **Adaptarse a cualquier formato y escala**: desde mesas casuales de Commander o eventos competitivos de cEDH hasta torneos 1v1 Construido y Limitado (Draft, Sealed, Presentaciones) con tramos automáticos por asistencia.
- **Crecer como plataforma SaaS modular**: diseñado con aislamiento estricto por cuenta, espacios de trabajo compartidos y arquitectura preparada para tienda (`/store`), jugadores (`/play`) y administración (`/admin`).

---

## 📸 Capturas de la aplicación

### Calculadora de torneos y reparto en crédito de tienda (Modo oscuro)
Panel principal con barra de KPIs fija, selector de modo de cálculo, parámetros del evento y reparto editable de vales de tienda con coste real vs. PVP percibido.

![Calculadora de torneos TopCut en modo oscuro](docs/screenshots/calculator-dark.png)

### Análisis de rentabilidad: Punto de equilibrio y Retorno percibido (Modo claro)
Gráfica interactiva de punto de equilibrio con línea de ingresos arrastrable, comparativa rápida de precios de entrada y retorno percibido (RTP y *Feel-Good*) por posición.

![Gráficas de punto de equilibrio y retorno percibido en modo claro](docs/screenshots/charts-light.png)

### Simulador de rondas (cEDH mesas de 4 y Suizo 1v1)
Simula eventos con premio fijo por mesa/ronda ganada (*pod bounty*) combinado con reparto del bote restante según clasificación final.

![Simulador de rondas cEDH y Suizo 1v1](docs/screenshots/rounds-simulator-dark.png)

### Analítica histórica y evolución temporal
Seguimiento agregado de beneficios, asistencia real vs. planificada, apalancamiento de premios, rotación de stock y evolución de ingresos frente a costes.

![Panel de analítica histórica y evolución temporal](docs/screenshots/analytics-dark.png)

---

## ✨ Funcionalidades principales

### 1. Calculadora económica y modos de cálculo
- **Entrada fija**: fija el precio por jugador y diseña premios y tramos superiores manteniendo la entrada invariante.
- **Beneficio fijo**: indica el beneficio neto objetivo y calcula la entrada recomendada con redondeo configurable.
- **Premios fijos**: asigna márgenes independientes por premio para derivar la entrada óptima.
- **Modo invitado sin registro**: permite probar al instante la viabilidad de un torneo en crédito de tienda antes de crear cuenta.

### 2. Formatos soportados
| Categoría | Formatos | Particularidades |
| :--- | :--- | :--- |
| **Multijugador** | `Commander`, `cEDH` | Mesas de 4 jugadores, propuestas cEDH y simulador de *pod bounty*. |
| **Construido 1v1** | `Modern`, `Standard`, `Pioneer`, `Pauper`, `Legacy`, `Vintage`, `Premodern`, `Otro 1v1` | Emparejamientos suizos 1v1 y staples de meta vía MTGTop8. |
| **Limitado / Sellado** | `Draft`, `Sealed`, `Presentación` | Cálculo automático de coste variable de material por jugador (sobres, pack, extras). |

### 3. Premios inteligentes, Scryfall y tramos de asistencia
- **Integración en vivo con Scryfall**: búsqueda de cartas, selector de edición/versión, precios en `€` y `$`, y caché offline de imágenes en `IndexedDB`.
- **Catálogo de Staples y Salt Score**: staples de Commander paginados con ordenación por *Salt Score*, filtro de *Reserved List* y staples de meta 1v1.
- **Premios híbridos**: combina cartas sueltas, vales de tienda con margen configurable, material sellado de distribuidor y sorteos de stock parado (`% Feel-Good`).
- **Escalado por tramos (`+24`, `+32`, `+48`, `+64`, `N`)**: copia rápida del tramo anterior y evaluación de cobertura incremental.

### 4. Simulador de rondas, Historial, Analítica y UX
- **Simulador de rondas**: alterna entre `cEDH (Mesas de 4)` y `Suizo 1v1` e importa datos directamente desde la calculadora.
- **Historial y Analítica**: registro privado de eventos con métricas de apalancamiento (PVP vs. coste), RTP medio, evolución temporal y recomendaciones.
- **Experiencia cuidada**: cambio instantáneo entre **tema oscuro y claro**, selector `€`/`$`, tutorial interactivo integrado y vistas en fase **Beta** para `Ligas`, `Inventario` y `Torneos en tu zona`.

---

## 🏛️ Arquitectura y portales

TopCut corre como un **monolito modular en Node.js (ESM)** sin dependencias pesadas de framework en frontend. Cada portal mantiene su propio prefijo de rutas, API y aislamiento de autenticación, y puede desplegarse junto o separado mediante `SERVICE_MODULES`:

| Portal | Ruta UI | API | Estado | Acceso |
| :--- | :--- | :--- | :--- | :--- |
| **Tienda** (`store`) | `/` y `/store` | `/api/tournaments`, `/api/insights`, `/api/profile`, `/api/account/*`, `/api/meta-staples` | Activo | Invitado (crédito) o cuenta Firebase Auth + espacios compartidos (`owner`, `editor`, `viewer`) |
| **Jugadores** (`player`) | `/play` | `/api/player/*` | Próximamente | Portal independiente en preparación para descubrimiento e inscripción |
| **Administración** (`admin`) | `/admin` | `/api/admin/*` | Activo | Exclusivo para cuentas Google en *allowlist* IAM (sin registro público, `noindex`) |

### Persistencia y seguridad
- **Backend único**: **Cloud Firestore v2** exclusivamente desde el servidor mediante `firebase-admin` (`db/firestore.mjs` + repositorios en `db/firestore/*.mjs`). El archivo [`firestore.rules`](./firestore.rules) bloquea todo acceso directo de clientes (`allow read, write: if false;`) y [`firestore.indexes.json`](./firestore.indexes.json) versiona los índices compuestos.
- **Separación multi-actor y privacidad financiera**: organizaciones N:M (`organizations/{orgId}`, `memberships/{orgId}_{uid}`, `invitations/{orgId}_{emailDocId}`), identidad separada (`users/{uid}`, `players/{uid}`) y separación física entre el evento público/operativo (`tournaments/{tid}`, ciclo de vida `draft` → `published` → `in_progress` → `closed` con `currentRound`) y las cuentas privadas de la tienda (`organizations/{orgId}/tournamentFinancials/{tid}`). El simulador sin sesión solo simula y no persiste datos.
- **Selección de organización**: cabecera HTTP `X-Organization-Id` con verificación estricta de membresía y correo verificado.
- **Endurecimiento HTTP**: cabeceras `CSP`, `HSTS`, `X-Frame-Options: DENY`, CORS restringido, límite de payload (`64 KB`) y *rate limiting* por IP.

---

## 🚀 Desarrollo local

### Requisitos
- **Node.js** `>= 18` (recomendado **Node 22**, usado en CI y Docker).

### Arranque rápido

```bash
# 1. Instalar dependencias
npm install

# 2. Iniciar servidor web + API en http://127.0.0.1:4173
#    (requiere credenciales ADC de Firebase para persistencia real en Firestore)
GOOGLE_CLOUD_PROJECT=tournament-calc-mtg npm start
```

> Sin sesión o sin conexión a Firestore, el simulador sigue funcionando en memoria en el navegador sin guardar datos en local.

### Verificación y tests

```bash
npm test
```

Ejecuta `node --test test/*.test.mjs` con stores en memoria (sin requerir base de datos local) cubriendo motor de cálculo, privacidad financiera, ciclo de vida de torneos, organizaciones/invitaciones N:M, portal de administración/IAM y modularidad de portales.

---

## ☁️ Despliegue

### Cloud Run + Firebase Hosting
Producción corre en **Google Cloud Run** (servicio `topcut`, región `europe-southwest1`, proyecto `tournament-calc-mtg`) detrás de **Firebase Hosting** ([`firebase.json`](./firebase.json)).

El despliegue se automatiza mediante GitHub Actions:
- [`.github/workflows/ci.yml`](./.github/workflows/ci.yml): comprobación de sintaxis y batería completa `npm test` en cada push/PR.
- [`.github/workflows/cloud-run.yml`](./.github/workflows/cloud-run.yml): construcción con [`Dockerfile`](./Dockerfile) y despliegue automático a Cloud Run en `main`.

#### Variables de entorno principales
| Variable | Descripción |
| :--- | :--- |
| `GOOGLE_CLOUD_PROJECT` | ID del proyecto GCP (`tournament-calc-mtg`). |
| `FIREBASE_API_KEY` / `FIREBASE_APP_ID` | Configuración pública de Firebase Auth para el cliente. |
| `ADMIN_OWNER_EMAILS` | Correos de Google con rol `owner` inicial en `/admin`. |
| `SERVICE_MODULES` | Módulos activos: `store,player,admin` (por defecto todos). |

### App nativa de macOS (WKWebView)

```bash
npm run build:mac   # compila dist/TournamentCalc.app (Intel x86_64)
npm run build:dmg   # genera dist/TorneosMTG-1.1.0-intel.dmg
```

En equipos con Apple Silicon (M1–M4) se ejecuta mediante **Rosetta 2**. Si Gatekeeper muestra aviso por firma ad-hoc, haz clic derecho → **Abrir**.

---

## 📚 Documentación adicional

- [`docs/FIREBASE_SAAS_PLAN.md`](./docs/FIREBASE_SAAS_PLAN.md): diseño de arquitectura SaaS, Firestore, autenticación y costes.
- [`PROXIMOS_PASOS_STOCK_PARADO.md`](./PROXIMOS_PASOS_STOCK_PARADO.md): hoja de ruta para rotación y catálogo de stock parado (*dead stock*).
