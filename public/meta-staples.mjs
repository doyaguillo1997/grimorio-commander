// MTGTop8 1v1 metagame staples configuration, snapshot fallback, and pure HTML parsers.
// Used by server.mjs (/api/meta-staples) and browser UI (public/app.js) in parallel to salt-scores.mjs.

export const MTGTOP8_FORMATS = {
  modern: { code: 'MO', defaultMetaId: '51' },
  standard: { code: 'ST', defaultMetaId: '52' },
  pioneer: { code: 'PI', defaultMetaId: '193' },
  pauper: { code: 'PAU', defaultMetaId: '145' },
  legacy: { code: 'LE', defaultMetaId: '39' },
  vintage: { code: 'VI', defaultMetaId: '82' },
  premodern: { code: 'PREM', defaultMetaId: '261' },
};

// Built-in fallback snapshot ([cardName, metaPct, avgCopies]) per format.
export const META_STAPLES_SNAPSHOT = {
  modern: [
    ['Flooded Strand', 33.0, 3.4],
    ['Arid Mesa', 32.2, 2.9],
    ['Polluted Delta', 28.2, 2.8],
    ['Marsh Flats', 27.8, 3.1],
    ['Thoughtseize', 25.4, 3.8],
    ['Bloodstained Mire', 25.0, 3.1],
    ['Lightning Bolt', 24.6, 3.3],
    ['Steam Vents', 24.5, 1.7],
    ["Mishra's Bauble", 23.2, 4.0],
    ["Urza's Saga", 22.2, 3.9],
    ['Boseiju, Who Endures', 20.8, 1.9],
    ['Scalding Tarn', 20.8, 2.3],
    ['Sink into Stupor', 20.7, 1.6],
    ['Thundering Falls', 20.6, 1.0],
    ['Solitude', 20.1, 3.9],
    ['Fatal Push', 20.0, 3.0],
    ['Sacred Foundry', 19.6, 2.1],
    ['Otawara, Soaring City', 18.5, 1.0],
    ['Hallowed Fountain', 18.2, 1.6],
    ['Watery Grave', 17.8, 1.7],
    ['Ragavan, Nimble Pilferer', 17.2, 3.5],
    ['Force of Negation', 16.8, 2.8],
    ['Orcish Bowmasters', 15.9, 3.7],
    ['Phlage, Titan of Fire\'s Fury', 14.5, 3.4],
  ],
  standard: [
    ['Multiversal Passage', 43.7, 3.1],
    ['Starting Town', 31.6, 3.2],
    ['Spell Snare', 28.6, 2.4],
    ['Gloomlake Verge', 26.3, 3.6],
    ['Hallowed Fountain', 24.5, 3.4],
    ['Requiting Hex', 23.5, 3.0],
    ['Watery Grave', 22.8, 3.5],
    ['Steam Vents', 22.1, 3.3],
    ['Sacred Foundry', 20.4, 3.0],
    ['Floodfarm Verge', 19.8, 3.4],
    ['Blazemire Verge', 18.9, 3.1],
    ['Thornspire Verge', 18.2, 3.2],
    ['Get Lost', 17.6, 2.7],
    ['Cut Down', 17.2, 2.9],
    ['Go for the Throat', 16.8, 3.1],
    ['Duress', 16.1, 2.5],
    ['Torch the Tower', 15.8, 3.4],
    ['Negate', 14.9, 2.0],
    ['Sheoldred, the Apocalypse', 14.2, 2.6],
    ['Enduring Curiosity', 13.7, 3.2],
  ],
  pioneer: [
    ['Steam Vents', 33.2, 3.6],
    ['Spirebluff Canal', 32.9, 3.9],
    ['Fatal Push', 30.0, 3.8],
    ['Thoughtseize', 30.0, 3.9],
    ['Riverglide Pathway', 29.0, 3.4],
    ['Boseiju, Who Endures', 28.1, 1.5],
    ['Fable of the Mirror-Breaker', 25.4, 3.8],
    ['Blood Crypt', 24.2, 3.6],
    ['Watery Grave', 22.8, 3.2],
    ['Blackcleave Cliffs', 21.6, 3.7],
    ['Blightstep Pathway', 20.5, 3.2],
    ['Otawara, Soaring City', 19.8, 1.2],
    ['Sheoldred, the Apocalypse', 18.9, 2.9],
    ['Mutavault', 18.1, 3.4],
    ['Treasure Cruise', 17.4, 3.6],
    ['Consider', 16.8, 4.0],
    ['Opt', 16.2, 3.5],
    ['Fiery Impulse', 15.6, 3.5],
    ['Lightning Axe', 14.9, 3.2],
    ['Picklock Prankster', 14.3, 3.8],
  ],
  pauper: [
    ['Bojuka Bog', 26.2, 1.7],
    ['Lórien Revealed', 24.9, 3.9],
    ['Counterspell', 23.0, 3.9],
    ['Lightning Bolt', 22.3, 3.9],
    ['Cast Down', 18.7, 3.4],
    ['Sneaky Snacker', 17.6, 3.8],
    ['Brainstorm', 16.9, 4.0],
    ['Galvanic Blast', 16.2, 4.0],
    ['Snuff Out', 15.8, 3.1],
    ['Spellstutter Sprite', 15.1, 4.0],
    ['Preordain', 14.8, 3.9],
    ['Great Furnace', 14.2, 3.8],
    ['Seat of the Synod', 13.7, 3.8],
    ['Vault of Whispers', 13.1, 3.5],
    ['Deadly Dispute', 12.8, 3.9],
    ['Ichor Wellspring', 12.4, 3.8],
    ['Chromatic Star', 11.9, 3.8],
    ['Kuldotha Rebirth', 11.5, 4.0],
    ['Writhing Chrysalis', 11.2, 4.0],
    ['Hydroblast', 10.6, 2.7],
  ],
  legacy: [
    ['Wasteland', 51.5, 3.8],
    ['Force of Will', 50.0, 3.9],
    ['Brainstorm', 46.6, 4.0],
    ['Misty Rainforest', 42.1, 2.5],
    ['Ponder', 41.6, 3.9],
    ['Lotus Petal', 37.2, 3.8],
    ['Polluted Delta', 34.8, 3.2],
    ['Underground Sea', 33.1, 2.4],
    ['Ancient Tomb', 31.4, 3.9],
    ['Daze', 29.8, 3.6],
    ['Force of Negation', 28.5, 2.1],
    ['Orcish Bowmasters', 27.6, 3.8],
    ['Volcanic Island', 26.2, 2.3],
    ['Scalding Tarn', 25.4, 2.8],
    ['Swords to Plowshares', 24.9, 3.9],
    ['Flooded Strand', 24.1, 2.9],
    ['Tundra', 22.8, 2.1],
    ['Chrome Mox', 21.5, 3.6],
    ['Thoughtseize', 20.9, 3.1],
    ['Dark Ritual', 19.8, 4.0],
  ],
  vintage: [
    ['Black Lotus', 90.6, 1.0],
    ['Mox Sapphire', 89.5, 1.0],
    ['Mox Jet', 88.5, 1.0],
    ['Mox Pearl', 84.6, 1.0],
    ["Urza's Saga", 73.6, 3.8],
    ['Vexing Bauble', 70.1, 2.9],
    ['Mox Ruby', 68.4, 1.0],
    ['Mox Emerald', 65.2, 1.0],
    ['Sol Ring', 62.0, 1.0],
    ['Mana Crypt', 58.7, 1.0],
    ['Force of Will', 56.4, 4.0],
    ['Mental Misstep', 54.1, 1.0],
    ['Gitaxian Probe', 52.8, 1.0],
    ['Lotus Petal', 50.6, 1.0],
    ['Ancestral Recall', 49.2, 1.0],
    ['Time Walk', 48.0, 1.0],
    ['Flusterstorm', 45.3, 2.4],
    ['Lurrus of the Dream-Den', 42.1, 1.0],
    ['Demonic Tutor', 39.8, 1.0],
    ['Underground Sea', 37.5, 2.3],
  ],
  premodern: [
    ['Swords to Plowshares', 38.9, 3.9],
    ['Wasteland', 32.4, 3.8],
    ['Wooded Foothills', 25.7, 3.2],
    ['Duress', 22.5, 3.6],
    ['Counterspell', 21.1, 3.7],
    ['Windswept Heath', 21.1, 3.3],
    ['Mishra\'s Factory', 19.8, 3.5],
    ['Lightning Bolt', 19.2, 3.8],
    ['Brainstorm', 18.6, 4.0],
    ['Port', 17.9, 3.6],
    ['Flooded Strand', 17.4, 3.4],
    ['Polluted Delta', 16.8, 3.1],
    ['Bloodstained Mire', 16.2, 2.9],
    ['Cabal Therapy', 15.6, 3.4],
    ['Smother', 14.8, 2.9],
    ['Disenchant', 14.2, 2.6],
    ['Rishadan Port', 13.8, 3.7],
    ['Naturalize', 13.1, 2.8],
    ['Mox Diamond', 12.6, 3.5],
    ['Dreadnought', 11.9, 4.0],
  ],
};

const BASIC_LAND_SET = new Set([
  'plains',
  'island',
  'swamp',
  'mountain',
  'forest',
  'wastes',
  'snow-covered plains',
  'snow-covered island',
  'snow-covered swamp',
  'snow-covered mountain',
  'snow-covered forest',
]);

export function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&apos;|&#39;|&#x27;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&');
}

export function extractMtgTop8MetaId(html, formatCode) {
  if (!html || !formatCode) return null;
  const escaped = String(formatCode).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const selMatch = String(html).match(
    new RegExp(`<select[^>]*id=meta_${escaped}[^>]*>([\\s\\S]*?)</select>`, 'i')
  );
  if (!selMatch) return null;
  const opts = [...selMatch[1].matchAll(/<option\s+value=(\d+)\s*>([^<]+)</gi)].map((m) => [
    m[1],
    decodeHtmlEntities(m[2]).trim(),
  ]);
  if (!opts.length) return null;
  const twoMonths = opts.find(([, label]) => /last 2 months/i.test(label));
  if (twoMonths) return twoMonths[0];
  const twoWeeks = opts.find(([, label]) => /last 2 weeks/i.test(label));
  if (twoWeeks) return twoWeeks[0];
  return opts[0][0];
}

export function parseMtgTop8TopCardsHtml(html) {
  if (!html) return [];
  const rowRe =
    /<tr[^>]*onclick="AffCard\([^"]*"[^>]*>\s*<td[^>]*>([^<]+)<\/td>\s*<td[^>]*>([\d.]+)\s*%<\/td>\s*<td[^>]*>([\d.]+)<\/td>/gi;
  const byName = new Map();
  for (const match of String(html).matchAll(rowRe)) {
    const name = decodeHtmlEntities(match[1]).replace(/\s+/g, ' ').trim();
    const key = name.toLowerCase();
    if (!name || BASIC_LAND_SET.has(key)) continue;
    const metaPct = Number(match[2]);
    const avgCopies = Number(match[3]);
    if (!Number.isFinite(metaPct) || !Number.isFinite(avgCopies)) continue;
    const prev = byName.get(key);
    if (!prev || metaPct > prev[1]) {
      byName.set(key, [name, Math.round(metaPct * 10) / 10, Math.round(avgCopies * 10) / 10]);
    }
  }
  return Array.from(byName.values()).sort((a, b) => b[1] - a[1]);
}

export function buildMetaStaplesMap(items = []) {
  const map = new Map();
  const sorted = Array.isArray(items)
    ? [...items].filter((x) => Array.isArray(x) && x[0]).sort((a, b) => (Number(b[1]) || 0) - (Number(a[1]) || 0))
    : [];
  sorted.forEach(([rawName, rawPct, rawAvg], idx) => {
    const name = String(rawName).trim();
    const metaPct = Number(rawPct);
    const avgCopies = Number(rawAvg);
    if (!name || !Number.isFinite(metaPct)) return;
    const info = {
      name,
      metaPct: Math.round(metaPct * 10) / 10,
      avgCopies: Number.isFinite(avgCopies) ? Math.round(avgCopies * 10) / 10 : 1,
      rank: idx + 1,
    };
    const fullKey = name.toLowerCase();
    if (!map.has(fullKey)) map.set(fullKey, info);
    const frontKey = name.split(' // ')[0].trim().toLowerCase();
    if (frontKey && !map.has(frontKey)) map.set(frontKey, info);
  });
  return map;
}

export function getCardMetaInfo(cardOrName, metaMap) {
  if (!(metaMap instanceof Map) || !metaMap.size) return null;
  const raw = typeof cardOrName === 'string' ? cardOrName : cardOrName?.name;
  if (!raw) return null;
  const fullKey = String(raw).trim().toLowerCase();
  if (metaMap.has(fullKey)) return metaMap.get(fullKey);
  const frontKey = fullKey.split(' // ')[0].trim();
  if (frontKey && metaMap.has(frontKey)) return metaMap.get(frontKey);
  return null;
}

export function getTopMetaNames(metaMap, limit = 80) {
  if (!(metaMap instanceof Map) || !metaMap.size) return [];
  const seen = new Set();
  const unique = [];
  for (const info of metaMap.values()) {
    const key = info.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(info);
  }
  unique.sort((a, b) => b.metaPct - a.metaPct || a.rank - b.rank);
  return unique.slice(0, Math.max(1, limit)).map((x) => x.name);
}

export function sortCardsByMeta(cards = [], metaMap) {
  if (!Array.isArray(cards) || !cards.length) return [];
  if (!(metaMap instanceof Map) || !metaMap.size) return [...cards];
  return cards
    .map((card, idx) => {
      const info = getCardMetaInfo(card, metaMap);
      return { card, idx, pct: info ? info.metaPct : -1 };
    })
    .sort((a, b) => {
      if (b.pct !== a.pct) return b.pct - a.pct;
      return a.idx - b.idx;
    })
    .map((x) => x.card);
}
