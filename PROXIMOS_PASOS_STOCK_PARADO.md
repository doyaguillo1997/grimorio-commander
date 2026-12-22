# Próximos pasos: Liquidación de Stock Parado (*Dead Stock*)

Hoja de ruta práctica para evolucionar la gestión de **stock parado** en la Calculadora de Torneos MTG: pasar de introducir artículos a mano en cada evento a disponer de un flujo conectado con el inventario real de la tienda y trazabilidad contable en **MongoDB**.

---

## 1. Definición y criterios de stock parado en una LGS

Un artículo se considera **stock parado** cuando bloquea capital y espacio de almacén o vitrina sin generar ventas en un plazo razonable.

- **Umbrales de antigüedad recomendados**:
  - **En observación (60–90 días)**: candidatas a *upsell* o lotes de participación.
  - **Stock parado (>90 días)**: prioridad para sorteos entre participantes y premios secundarios.
  - **Stock crítico (>180 días)**: liquidación prioritaria (su coste real en caja ya está hundido; mantenerlo en balda empeora el flujo de caja y el orden del local).
- **Categorías típicas en tienda**:
  - *Singles* estancadas en carpeta o en Cardmarket (baja liquidez o precio desactualizado).
  - Accesorios de colecciones pasadas: tapetes, fundas, cajas de mazo o dados con rotación baja.
  - Producto sellado desfasado: mazos preconstruidos antiguos, *bundles* incompletos o cajas sueltas.
  - Material promocional sobrante de eventos anteriores (*promos*, sobres promocionales).
- **Diferencia entre tres precios**:
  1. **Coste contable / adquisición (`unitCost`)**: lo que costó en distribuidor o compra a cliente.
  2. **Coste hundido / liquidación**: valoración prudente si se da por perdido o depreciado (configurable para no distorsionar el margen real de caja).
  3. **PVP percibido (`marketPrice`)**: el valor que percibe el jugador al ganarlo (Cardmarket/Scryfall o PVP de tienda).

---

## 2. Flujo operativo objetivo en la aplicación

```text
[1. Ingesta de stock]       CSV Cardmarket / TPV o alta manual rápida
         │
         ▼
[2. Catálogo dead_stock]    Antigüedad, coste, PVP actual, qty disponible
         │
         ▼
[3. Sugerencia en Diseñador] Selección óptima según presupuesto y objetivo Feel-Good %
         │
         ▼
[4. Cierre del torneo]      "Guardar torneo realizado…" descuenta qty con $inc atómico
         │
         ▼
[5. Insights de rotación]   Capital liberado/mes, antigüedad media y retención real
```

1. **Ingesta**: dar de alta artículos a mano o importar un CSV exportado de Cardmarket / TPV.
2. **Selección**: desde la pestaña *Sorteo / Stock parado*, elegir directamente artículos del catálogo (en vez de teclearlos cada semana) o pulsar *"Sugerir lote"*.
3. **Cierre atómico**: al confirmar *"Guardar torneo realizado…"*, el backend registra el torneo en `tournaments` y descuenta automáticamente las unidades usadas en `dead_stock_items`.
4. **Seguimiento**: la vista *Insights* consolida cuánto capital inmovilizado se ha movido al mes y qué efecto tuvo en la asistencia y el `% Feel-Good`.

---

## 3. Modelo de datos propuesto en MongoDB

### Nueva colección: `dead_stock_items`

```json
{
  "_id": "ObjectId",
  "sku": "ACC-PLAYMAT-MKM-01",
  "name": "Tapete Murders at Karlov Manor",
  "category": "accessory",
  "formatTags": ["modern", "commander", "draft"],
  "acquiredAt": "2026-04-12",
  "daysInStock": 254,
  "unitCost": 6.5,
  "marketPrice": 22.0,
  "qtyAvailable": 4,
  "source": "tpv",
  "scryfallId": null,
  "notes": "Sin ventas desde verano",
  "createdAt": "2026-12-22T16:00:00.000Z",
  "updatedAt": "2026-12-22T16:00:00.000Z"
}
```

- `category`: `"single"` | `"accessory"` | `"sealed"` | `"promo"` | `"other"`.
- `source`: `"manual"` | `"cardmarket_csv"` | `"tpv_csv"`.
- **Índices recomendados**:
  - `{ qtyAvailable: 1, acquiredAt: 1 }` (listar solo disponibles, más antiguos primero).
  - `{ category: 1, formatTags: 1 }` (filtrar rápido por formato del torneo).
  - `{ sku: 1 }` (`unique: true, sparse: true` para re-importaciones CSV idempotentes).

### Relación con `tournaments.config.prizes`

Cada línea de premio procedente del inventario guarda referencia al artículo:

```json
{
  "kind": "raffle",
  "isDeadStock": true,
  "stockItemId": "67683...",
  "name": "Tapete Murders at Karlov Manor",
  "place": "Sorteo",
  "qty": 2,
  "manualCost": 6.5,
  "marketValue": 22.0
}
```

Al guardar un torneo realizado en `POST /api/tournaments`, para cada premio con `stockItemId` se aplica un descuento atómico:

```js
await db.collection('dead_stock_items').updateOne(
  { _id: new ObjectId(prize.stockItemId), qtyAvailable: { $gte: prize.qty } },
  { $inc: { qtyAvailable: -prize.qty }, $set: { updatedAt: new Date().toISOString() } }
);
```

*(Si se elimina el torneo del historial, permitir opcionalmente revertir stock con `$inc: { qtyAvailable: +prize.qty }`.)*

---

## 4. Algoritmo de recomendación de premios con stock parado

Dado un torneo (`format`, `players`, `entryFee`, `targetMarginPct`, `targetFeelGoodPct`):

1. **Filtrado de candidatos**: artículos con `qtyAvailable > 0` y `daysInStock >= 90` (priorizar `formatTags` coincidentes con el formato del evento, o genéricos si es accesorio/promo).
2. **Puntuación de prioridad**:
   - Mayor antigüedad (`daysInStock`) → mayor prioridad de salida.
   - Mayor apalancamiento (`marketPrice / max(unitCost, 0.01)`) → más valor percibido por euro de coste.
3. **Regla de asignación automática**:
   - **Sorteo casual (`Sorteo`)**: artículos con buen PVP visual (`10–30 €`) y ratio `PVP/coste >= 2.0` (tapetes, fundas premium, mazos parados). Elevan rápido el `% Feel-Good`.
   - **Participación (`Participación`)**: artículos de bajo coste unitario y mucha cantidad (promos, fundas sueltas, sobres antiguos) cuando `qtyAvailable >= players`.
   - **Premio Top secundario (`3º-4º` / `Top 8`)**: *singles* estancadas relevantes para el formato (`formatTags` coincide), sin sobrecargar de material repetido.
4. **Límites de protección**:
   - No repetir el mismo `sku` más de `1–2` veces en un torneo salvo en `Participación`.
   - No proponer artículos cuyo `unitCost` haga caer el margen neto del torneo por debajo de `targetMarginPct`.

---

## 5. Nuevas métricas de control para el tendero

| Métrica | Fórmula | Qué responde |
| :--- | :--- | :--- |
| **Rotación de stock parado (€/mes)** | Suma de `unitCost * qty` liquidada en el mes | ¿A qué ritmo estoy vaciando la balda estancada? |
| **Antigüedad media del stock salido** | Media ponderada de `daysInStock` de artículos entregados | ¿Estoy sacando realmente lo más viejo? |
| **Conversión de inmovilizado a caja** | $\text{Recaudación neta atribuible} / \text{Coste hundido usado}$ | ¿Cuánta caja viva genera usar este inventario como anzuelo? |
| **Impacto Feel-Good del stock** | $\text{Feel-Good \% (con sorteos)} - \text{Feel-Good \% (solo puestos)}$ | ¿Cuántos jugadores adicionales salen con algo gracias al stock parado? |
| **Valor restante en stock crítico** | Suma de `unitCost * qtyAvailable` con `daysInStock > 180` | ¿Cuánto capital sigue atrapado pendiente de planificar? |

---

## 6. Fases de implementación recomendadas

### Fase 1 — Catálogo básico y descuento automático (*Quick Win*)
- Crear colección `dead_stock_items` en `db/mongo.mjs` y endpoints REST (`/api/dead-stock` `GET`/`POST`/`PATCH`/`DELETE`).
- Añadir selector rápido *"Elegir de stock parado"* en la pestaña *Sorteo / Stock parado* del Diseñador (con fallback en `localStorage` para GitHub Pages).
- Descontar `qtyAvailable` automáticamente al guardar un torneo realizado.

### Fase 2 — Importador CSV y refresco de precios
- Importador CSV en navegador (sin subir datos a terceros):
  - **Plantilla genérica TPV**: `sku,name,category,acquiredAt,unitCost,marketPrice,qtyAvailable,formatTags`.
  - **Exportación de stock de Cardmarket**: mapear nombre, expansión, precio, fecha de alta y cantidad; cruzar con Scryfall para refrescar el PVP actual.
- Filtro automático para marcar como *candidatos* todo lo que supere 90 días sin movimiento.

### Fase 3 — Auto-armado óptimo y cierre contable
- Botón **"Sugerir lote de sorteos"** en el Diseñador (objetivo: subir `Feel-Good %` al 50–60 % manteniendo el margen mínimo protegido).
- Panel en *Insights* con gráfico mensual de **capital liberado**, **antigüedad media liquidada** y comparativa de retención (asistencia de los eventos con sorteo frente a los eventos sin sorteo).
- Exportación mensual CSV/JSON de bajas de inventario por evento para facilitar la contabilidad y control de mermas.
