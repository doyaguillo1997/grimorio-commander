// Official EDHREC Top 100 Saltiest Cards snapshot + Commander Game Changers / cEDH staples.
// Used for immediate Salt Score sorting in the UI and as fallback if /api/salt-scores is unavailable.

export const SALT_SCORES_SNAPSHOT = [
  ['Stasis', 3.05],
  ['Armageddon', 2.98],
  ['Winter Orb', 2.93],
  ['The Tabernacle at Pendrell Vale', 2.83],
  ['Rhystic Study', 2.82],
  ['Tergrid, God of Fright', 2.81],
  ['Grand Arbiter Augustin IV', 2.76],
  ['Vivi Ornitier', 2.71],
  ['Static Orb', 2.71],
  ['Ravages of War', 2.63],
  ['Smothering Tithe', 2.62],
  ['Jokulhaups', 2.59],
  ['Obliterate', 2.58],
  ['Vorinclex, Voice of Hunger', 2.55],
  ['Sunder', 2.52],
  ["Thassa's Oracle", 2.5],
  ['Jin-Gitaxias, Core Augur', 2.5],
  ['Humility', 2.48],
  ['Drannith Magistrate', 2.47],
  ['The One Ring', 2.45],
  ['Devastation', 2.44],
  ['Decree of Annihilation', 2.39],
  ['Opposition Agent', 2.39],
  ['Worldfire', 2.38],
  ['Cyclonic Rift', 2.35],
  ['Toxrill, the Corrosive', 2.33],
  ['Winter Moon', 2.32],
  ['Farewell', 2.32],
  ['Hokori, Dust Drinker', 2.32],
  ['Rising Waters', 2.31],
  ['Fierce Guardianship', 2.29],
  ['Apocalypse', 2.29],
  ['Sheoldred, the Apocalypse', 2.28],
  ['Blood Moon', 2.24],
  ["Gaea's Cradle", 2.23],
  ['Urza, Lord High Artificer', 2.23],
  ['Smokestack', 2.22],
  ['Expropriate', 2.21],
  ['Jin-Gitaxias, Progress Tyrant', 2.21],
  ['Nether Void', 2.18],
  ['Tectonic Break', 2.17],
  ['Back to Basics', 2.16],
  ['Force of Will', 2.15],
  ['Braids, Cabal Minion', 2.15],
  ['Notion Thief', 2.14],
  ['Edgar Markov', 2.11],
  ['Global Ruin', 2.11],
  ['Ruination', 2.11],
  ['Mana Breach', 2.11],
  ["Yuriko, the Tiger's Shadow", 2.1],
  ['The Legend of Yangchen', 2.09],
  ['Orcish Bowmasters', 2.09],
  ['Sen Triplets', 2.08],
  ['Deadpool, Trading Card', 2.06],
  ['Narset, Parter of Veils', 2.06],
  ['Glacial Chasm', 2.04],
  ['Aura Shards', 2.04],
  ['Mana Drain', 2.03],
  ['Kinnan, Bonder Prodigy', 2.02],
  ['Mindslaver', 2.02],
  ['Wake of Destruction', 2.01],
  ['Grave Pact', 2.01],
  ['Hullbreaker Horror', 2],
  ['Tsunami', 2],
  ['Epicenter', 2],
  ['Catastrophe', 2],
  ['The Ur-Dragon', 1.99],
  ['Acid Rain', 1.98],
  ['Emrakul, the Promised End', 1.98],
  ['Overwhelming Splendor', 1.97],
  ['Blightsteel Colossus', 1.97],
  ['Void Winnower', 1.97],
  ['Prismari, the Inspiration', 1.97],
  ["Teferi's Protection", 1.96],
  ['Flashfires', 1.95],
  ['Force of Negation', 1.95],
  ['Magus of the Moon', 1.93],
  ["Thieves' Auction", 1.92],
  ['Scrambleverse', 1.92],
  ['Mana Vortex', 1.92],
  ['Impending Disaster', 1.92],
  ['Elesh Norn, Mother of Machines', 1.92],
  ['Boiling Seas', 1.92],
  ['Dictate of Erebos', 1.91],
  ['Thoughts of Ruin', 1.91],
  ['Ulamog, the Defiler', 1.91],
  ['Warp World', 1.9],
  ['Time Stretch', 1.9],
  ['Boil', 1.89],
  ['Demonic Consultation', 1.88],
  ['Torpor Orb', 1.88],
  ['Jodah, the Unifier', 1.86],
  ['Esper Sentinel', 1.86],
  ['Etali, Primal Conqueror', 1.85],
  ['Improvisation Capstone', 1.84],
  ['Maha, Its Feathers Night', 1.83],
  ['Ad Nauseam', 1.83],
  ['Possessed Portal', 1.82],
  ['Consecrated Sphinx', 1.82],
  ['Rule of Law', 1.81],
  // High-salt Commander Game Changers / cEDH staples
  ['Mana Vault', 1.8],
  ['Ancient Tomb', 1.79],
  ['Demonic Tutor', 1.78],
  ['Vampiric Tutor', 1.77],
  ['Imperial Seal', 1.76],
  ['Chrome Mox', 1.75],
  ['Mox Diamond', 1.74],
  ["Lion's Eye Diamond", 1.73],
  ['Grim Monolith', 1.72],
  ['Mox Opal', 1.71],
  ['Underworld Breach', 1.7],
  ['Gilded Drake', 1.69],
  ['Wheel of Fortune', 1.68],
  ['Intuition', 1.67],
  ["Yawgmoth's Will", 1.66],
  ['Survival of the Fittest', 1.65],
  ['Necropotence', 1.64],
  ['Seedborn Muse', 1.63],
  ["Bolas's Citadel", 1.62],
  ['Food Chain', 1.61],
  ['Mystic Remora', 1.6],
  ['Silence', 1.59],
  ['Grand Abolisher', 1.58],
  ['Deflecting Swat', 1.57],
  ['Deadly Rollick', 1.56],
  ['Flusterstorm', 1.55],
  ['Mindbreak Trap', 1.54],
  ['Cabal Coffers', 1.52],
  ["Mishra's Workshop", 1.5],
  ['Timetwister', 1.48],
  ['Chains of Mephistopheles', 1.46],
];

function normalizeName(raw) {
  return String(raw || '').trim().toLowerCase();
}

export function buildSaltMap(entries = SALT_SCORES_SNAPSHOT) {
  const map = new Map();
  if (!Array.isArray(entries)) return map;
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const [rawName, rawScore] = entry;
    const score = Number(rawScore);
    if (!rawName || !Number.isFinite(score)) continue;
    const fullKey = normalizeName(rawName);
    if (!map.has(fullKey) || score > map.get(fullKey)) {
      map.set(fullKey, Math.round(score * 100) / 100);
    }
    const frontFace = fullKey.split(' // ')[0].trim();
    if (frontFace && frontFace !== fullKey && (!map.has(frontFace) || score > map.get(frontFace))) {
      map.set(frontFace, Math.round(score * 100) / 100);
    }
  }
  return map;
}

export function getCardSaltScore(cardOrName, saltMap = null) {
  const map = saltMap instanceof Map ? saltMap : buildSaltMap();
  const rawName = typeof cardOrName === 'string' ? cardOrName : cardOrName?.name;
  const fullKey = normalizeName(rawName);
  if (!fullKey) return null;
  if (map.has(fullKey)) return map.get(fullKey);
  const frontFace = fullKey.split(' // ')[0].trim();
  if (frontFace && map.has(frontFace)) return map.get(frontFace);
  return null;
}

export function sortCardsBySalt(cards = [], saltMap = null) {
  const map = saltMap instanceof Map ? saltMap : buildSaltMap();
  if (!Array.isArray(cards)) return [];
  return cards
    .map((card, index) => ({
      card,
      index,
      salt: getCardSaltScore(card, map),
    }))
    .sort((a, b) => {
      const aHas = a.salt !== null;
      const bHas = b.salt !== null;
      if (aHas && bHas && a.salt !== b.salt) return b.salt - a.salt;
      if (aHas !== bHas) return aHas ? -1 : 1;
      return a.index - b.index;
    })
    .map((entry) => entry.card);
}

export function getTopSaltyNames(saltMap = null, limit = 120) {
  const map = saltMap instanceof Map ? saltMap : buildSaltMap();
  const seen = new Set();
  const pairs = [];
  for (const [name, score] of SALT_SCORES_SNAPSHOT) {
    const key = normalizeName(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    pairs.push([name, map.get(key) ?? score]);
  }
  // Include any live EDHREC names not already in snapshot
  for (const [key, score] of map.entries()) {
    if (seen.has(key) || key.includes(' // ')) continue;
    seen.add(key);
    pairs.push([key, score]);
  }
  pairs.sort((a, b) => b[1] - a[1]);
  return pairs.slice(0, Math.max(0, limit)).map(([name]) => name);
}
