import { formatMoney, getMarketPrice } from '../calc.mjs';

const SCRYFALL_CACHE_TTL_MS = 10 * 60 * 1000;
const scryfallCache = new Map();

export function normalizeScryfallCard(card) {
  const face = Array.isArray(card.card_faces) && card.card_faces[0] ? card.card_faces[0] : null;
  const imgs = card.image_uris || face?.image_uris || {};
  const prices = card.prices || {};
  return {
    id: card.id,
    name: card.name,
    setName: card.set_name || '',
    setCode: (card.set || '').toUpperCase(),
    collectorNumber: card.collector_number || '',
    releasedAt: card.released_at || '',
    reserved: !!card.reserved,
    printsSearchUri: card.prints_search_uri || '',
    digital: !!card.digital,
    finishes: Array.isArray(card.finishes) ? card.finishes : [],
    lang: card.lang || 'en',
    rarity: card.rarity || '',
    typeLine: card.type_line || '',
    imageSmall: imgs.small || imgs.normal || '',
    imageNormal: imgs.normal || imgs.large || imgs.small || '',
    scryfallUri: card.scryfall_uri || '',
    prices: {
      eur: prices.eur ?? null,
      eur_foil: prices.eur_foil ?? null,
      usd: prices.usd ?? null,
      usd_foil: prices.usd_foil ?? null,
    },
  };
}

export async function scryfallSearchPage(params, page = 1, signal) {
  const searchParams = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') searchParams.set(k, String(v));
  }
  searchParams.set('page', String(page));
  const cacheKey = `page:${searchParams.toString()}`;
  const cached = scryfallCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < SCRYFALL_CACHE_TTL_MS) {
    return cached.payload;
  }

  const url = `https://api.scryfall.com/cards/search?${searchParams.toString()}`;
  const res = await fetch(url, {
    signal,
    headers: { Accept: 'application/json' },
  });

  if (res.status === 404) {
    const empty = { cards: [], totalCards: 0, hasMore: false, nextPage: page };
    scryfallCache.set(cacheKey, { ts: Date.now(), payload: empty });
    return empty;
  }
  if (!res.ok) {
    const err = new Error(`Scryfall devolvió error ${res.status}. Inténtalo en unos segundos.`);
    err.status = res.status;
    throw err;
  }

  const body = await res.json();
  const cards = (Array.isArray(body.data) ? body.data : []).map(normalizeScryfallCard);
  const payload = {
    cards,
    totalCards: Number(body.total_cards) || cards.length,
    hasMore: !!body.has_more,
    nextPage: page + 1,
  };
  scryfallCache.set(cacheKey, { ts: Date.now(), payload });
  return payload;
}

export async function scryfallSearch(params, limit = 20, signal) {
  const page = await scryfallSearchPage(params, 1, signal);
  return limit > 0 ? page.cards.slice(0, limit) : page.cards;
}

export async function fetchScryfallCards(query, unique, signal) {
  const params = { q: query, unique };
  if (unique === 'prints') {
    params.order = 'released';
    params.dir = 'desc';
  }
  return scryfallSearch(params, 20, signal);
}

export async function fetchPrints(card) {
  if (!card) return [];
  if (card.printsSearchUri) {
    const cacheKey = `prints:${card.printsSearchUri}`;
    const cached = scryfallCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < SCRYFALL_CACHE_TTL_MS) return cached.cards;
    try {
      const res = await fetch(card.printsSearchUri, { headers: { Accept: 'application/json' } });
      if (res.ok) {
        const body = await res.json();
        const cards = (Array.isArray(body.data) ? body.data : [])
          .map(normalizeScryfallCard)
          .filter((c) => !c.digital)
          .slice(0, 120);
        scryfallCache.set(cacheKey, { ts: Date.now(), cards });
        return cards;
      }
    } catch {
      // Fall back to exact-name search below
    }
  }
  try {
    const cards = await scryfallSearch(
      { q: `!"${card.name}"`, unique: 'prints', order: 'released', dir: 'desc' },
      120
    );
    return cards.filter((c) => !c.digital).slice(0, 120);
  } catch {
    return [];
  }
}

export function formatPrintOptionLabel(card, currency = 'eur') {
  const year = card.releasedAt ? card.releasedAt.slice(0, 4) : '';
  const market = getMarketPrice(card.prices, currency, 'nonfoil');
  const price = market.price !== null ? formatMoney(market.price, currency) : '—';
  return `${card.setCode} · ${card.setName}${card.collectorNumber ? ` #${card.collectorNumber}` : ''}${
    year ? ` (${year})` : ''
  } — ${price}`;
}
