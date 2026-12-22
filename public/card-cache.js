// Local IndexedDB cache for selected MTG card images & metadata.
// Degrades gracefully to remote Scryfall URLs if IndexedDB or CORS fetch is unavailable.

const DB_NAME = 'mtg-card-cache';
const DB_VERSION = 1;
const STORE_NAME = 'cards';
const MAX_CACHED_CARDS = 200;

/** @type {Promise<IDBDatabase | null> | null} */
let dbPromise = null;
/** @type {Map<string, string>} */
const memoryObjectUrls = new Map();

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('savedAt', 'savedAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/**
 * @param {any} card
 */
function stripCardMeta(card) {
  return {
    id: card.id,
    name: card.name,
    setName: card.setName || '',
    setCode: card.setCode || '',
    collectorNumber: card.collectorNumber || '',
    releasedAt: card.releasedAt || '',
    rarity: card.rarity || '',
    typeLine: card.typeLine || '',
    imageSmall: card.imageSmall || '',
    imageNormal: card.imageNormal || card.imageUrl || card.imageSmall || '',
    scryfallUri: card.scryfallUri || '',
    printsSearchUri: card.printsSearchUri || '',
    digital: !!card.digital,
    finishes: Array.isArray(card.finishes) ? card.finishes : [],
    lang: card.lang || 'en',
    prices: {
      eur: card.prices?.eur ?? null,
      eur_foil: card.prices?.eur_foil ?? null,
      usd: card.prices?.usd ?? null,
      usd_foil: card.prices?.usd_foil ?? null,
    },
  };
}

/**
 * @param {string} id
 * @param {Blob | null | undefined} blob
 * @returns {string | null}
 */
function cacheBlobUrl(id, blob) {
  if (!id || !blob || typeof URL === 'undefined' || !URL.createObjectURL) return null;
  const existing = memoryObjectUrls.get(id);
  if (existing) return existing;
  try {
    const url = URL.createObjectURL(blob);
    memoryObjectUrls.set(id, url);
    return url;
  } catch {
    return null;
  }
}

/**
 * @param {IDBDatabase} db
 * @param {string} id
 * @returns {Promise<any>}
 */
function idbGet(db, id) {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * @param {IDBDatabase} db
 * @returns {Promise<void>}
 */
function pruneOldCards(db) {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const countReq = store.count();
      countReq.onsuccess = () => {
        const total = countReq.result || 0;
        let toDelete = total - MAX_CACHED_CARDS;
        if (toDelete <= 0) {
          resolve();
          return;
        }
        const index = store.index('savedAt');
        const cursorReq = index.openCursor(null, 'next');
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor || toDelete <= 0) {
            resolve();
            return;
          }
          const key = String(cursor.primaryKey);
          store.delete(cursor.primaryKey);
          const objUrl = memoryObjectUrls.get(key);
          if (objUrl) {
            URL.revokeObjectURL(objUrl);
            memoryObjectUrls.delete(key);
          }
          toDelete -= 1;
          cursor.continue();
        };
        cursorReq.onerror = () => resolve();
      };
      countReq.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Synchronous lookup for an already-created object URL in memory.
 * @param {string | undefined | null} id
 * @returns {string | null}
 */
export function getCachedObjectUrl(id) {
  if (!id) return null;
  return memoryObjectUrls.get(id) || null;
}

/**
 * Fetch image blob (CORS) and persist card metadata + blob in IndexedDB.
 * Returns object URL if cached, else falls back to remote URL.
 * @param {any} card
 * @returns {Promise<string>}
 */
export async function saveCard(card) {
  const fallbackUrl = card?.imageNormal || card?.imageUrl || card?.imageSmall || '';
  if (!card?.id) return fallbackUrl;

  const db = await openDb();
  let imageBlob = null;

  const existing = db ? await idbGet(db, card.id) : null;
  if (existing?.imageBlob) {
    imageBlob = existing.imageBlob;
  } else if (fallbackUrl && typeof fetch === 'function') {
    try {
      const res = await fetch(fallbackUrl, { mode: 'cors' });
      if (res.ok) {
        const blob = await res.blob();
        if (blob && blob.size > 0) imageBlob = blob;
      }
    } catch {
      imageBlob = null;
    }
  }

  if (db) {
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({
          id: card.id,
          card: stripCardMeta(card),
          imageBlob,
          savedAt: Date.now(),
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    await pruneOldCards(db);
  }

  const objUrl = cacheBlobUrl(card.id, imageBlob);
  return objUrl || fallbackUrl;
}

/**
 * Save a card only if it is not yet stored with an image blob in IndexedDB.
 * @param {any} card
 * @returns {Promise<string>}
 */
export async function ensureCardCached(card) {
  const fallbackUrl = card?.imageNormal || card?.imageUrl || card?.imageSmall || '';
  if (!card?.id) return fallbackUrl;
  const db = await openDb();
  if (!db) return fallbackUrl;
  const existing = await idbGet(db, card.id);
  if (existing?.imageBlob) {
    return cacheBlobUrl(card.id, existing.imageBlob) || fallbackUrl;
  }
  return saveCard(card);
}

/**
 * Return cached object URL from memory or IndexedDB, else fallbackUrl.
 * @param {string | undefined | null} id
 * @param {string} [fallbackUrl]
 * @returns {Promise<string>}
 */
export async function getImageUrl(id, fallbackUrl = '') {
  if (!id) return fallbackUrl;
  const mem = memoryObjectUrls.get(id);
  if (mem) return mem;
  const db = await openDb();
  if (!db) return fallbackUrl;
  const entry = await idbGet(db, id);
  if (entry?.imageBlob) {
    return cacheBlobUrl(id, entry.imageBlob) || fallbackUrl;
  }
  return fallbackUrl;
}

/**
 * List most recently saved cards (newest first).
 * @param {number} [limit]
 * @returns {Promise<Array<{ card: any, imageUrl: string }>>}
 */
export async function listSavedCards(limit = 24) {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const index = tx.objectStore(STORE_NAME).index('savedAt');
      /** @type {Array<{ card: any, imageUrl: string }>} */
      const items = [];
      const req = index.openCursor(null, 'prev');
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor || items.length >= limit) {
          resolve(items);
          return;
        }
        const entry = cursor.value;
        if (entry?.card) {
          const fallback = entry.card.imageSmall || entry.card.imageNormal || '';
          const objUrl = cacheBlobUrl(entry.id, entry.imageBlob);
          items.push({ card: entry.card, imageUrl: objUrl || fallback });
        }
        cursor.continue();
      };
      req.onerror = () => resolve(items);
    } catch {
      resolve([]);
    }
  });
}

/**
 * Remove a card from IndexedDB and revoke its object URL if present.
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function removeSavedCard(id) {
  if (!id) return;
  const objUrl = memoryObjectUrls.get(id);
  if (objUrl) {
    try {
      URL.revokeObjectURL(objUrl);
    } catch {
      // Ignore revoke errors
    }
    memoryObjectUrls.delete(id);
  }
  const db = await openDb();
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Update metadata/prices for an already-saved card without refetching the image blob.
 * @param {string} id
 * @param {any} card
 * @returns {Promise<void>}
 */
export async function updateSavedCardMeta(id, card) {
  if (!id || !card) return;
  const db = await openDb();
  if (!db) return;
  const existing = await idbGet(db, id);
  if (!existing) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({
        ...existing,
        card: stripCardMeta({ ...existing.card, ...card, id }),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
