# Grimorio Commander

Calculadora de torneos **100% enfocada en Magic: The Gathering Commander** con estética RPG de códice de mesa (marcos de latón, obsidiana y tipografía serif). Combina **MongoDB local** (`mongod` en `127.0.0.1:27017`) + API Node (`server.mjs`) con **fallback automático offline a `localStorage`** para desplegarse como **GitHub Pages** 100% estática y como app nativa de **macOS WKWebView** (`dist/TournamentCalc.app`).

Consulta precios, ediciones e imágenes directamente en la API pública de **Scryfall** (CORS habilitado).

## Vistas principales

- **Mesa**: diseñador principal de torneos Commander (mesas de 4 jugadores).
  - **Modo `Entrada` como principal** (`16` jugadores / `4 mesas`, entrada fija `15 €` por defecto). También disponibles `Fijo` y `% Margen`.
  - **Listas de premios recomendadas con Staples Commander y cEDH** (modo `Entrada`): genera **5 propuestas** (3 de Commander general + 2 exclusivas de **meta cEDH**: `cEDH · Mesa Final (55/15/15/15)` y `cEDH · Pod Final + Semifinalistas` usando ~90 staples top cEDH de Scryfall) al **`100%`**, **`85%`** o **`75%`** de la recaudación esperada. Usa el precio publicado en Scryfall y aplica automáticamente **+20% de sobrecoste** a cartas antiguas (`≤2003`) o de la **Reserved List**, con switch para **incluir o excluir Reserved List**.
  - **Tramos de asistencia con entrada invariante**: `Premios base` + tramos condicionados (`+24`, `+32`, `+48`, `+64` o `N`). La entrada nunca cambia al añadir o simular tramos superiores; cada tramo evalúa la **cobertura incremental** respecto al tramo anterior (`16 → 32`, `32 → 48`).
  - **Catálogo completo de Staples Commander**: paginación real de Scryfall (**175 cartas por página** con scroll infinito y botón *Cargar más staples*, sin límite de 20/24 cartas), filtros por texto, precio y Reserved List, y **selector de versión/edición** (`#card-version-dialog`) antes de añadir cualquier carta o al editar premios existentes.
  - **Control de costes, vales, sellado y stock parado**: distinción entre PVP publicado y coste real, simulador de reparto en vales (modo `Entrada`), sellado distribuidor y sorteos de stock parado (`% Feel-Good`).
  - **Biblioteca offline de imágenes**: caché persistente en **IndexedDB** (`mtg-card-cache`, máx. 200).
  - **Gráficas interactivas**: punto de equilibrio con pendiente arrastrable y retorno percibido por puesto.
- **cEDH**: simulador externo con premio fijo por mesa ganada (*pod bounty*) y bote por clasificación final.
- **Crónica**: historial de torneos Commander (MongoDB o `localStorage`) con filtro por modalidad (`Semanal / Casual`, `cEDH / Competitivo`, `Liga Commander`, `FNM Commander`, `Especial / Precon`).
- **Oráculo**: métricas temporales, evolución, mix de costes vs PVP y recomendaciones automáticas.

## Documentación adicional

- [PROXIMOS_PASOS_STOCK_PARADO.md](./PROXIMOS_PASOS_STOCK_PARADO.md): hoja de ruta para rotación y catálogo de stock parado (*dead stock*).

## Uso local y verificación

```bash
npm run db:start   # arranca mongod local en :27017 si no está activo
npm start          # sirve web + API REST en http://127.0.0.1:4173
npm test           # ejecuta node --test test/ (26/26 tests: motor + MongoDB)
```

## App nativa de macOS e instalador DMG

```bash
npm run build:mac   # compila dist/TournamentCalc.app (Intel x86_64)
npm run build:dmg   # genera dist/TorneosMTG-1.1.0-intel.dmg (Intel x86_64)
```

En Macs con Apple Silicon (M1–M4) se ejecuta mediante **Rosetta 2**. Si Gatekeeper muestra aviso por firma ad-hoc, haz clic derecho → **Abrir**.

## Despliegue en GitHub Pages

1. Sube este repositorio a GitHub (rama `main`).
2. En **Settings → Pages → Build and deployment**, elige **Source: GitHub Actions**.
3. El workflow `.github/workflows/pages.yml` publica automáticamente `public/` (incluye `public/.nojekyll`) en modo 100% estático con `localStorage`.
