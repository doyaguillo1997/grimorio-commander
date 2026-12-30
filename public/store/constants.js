export const STORAGE_KEY = 'mtg-commander-calc:v2';
export const THEME_STORAGE_KEY = 'commander-calc-theme';

// Deterministic fallback staples when offline so Commander example lists always render.
export const OFFLINE_COMMANDER_STAPLES = [
  { id: 'off-sol', name: 'Sol Ring', setCode: 'CMM', setName: 'Commander Masters', collectorNumber: '410', releasedAt: '2023-08-04', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '1.50', usd: '1.80' } },
  { id: 'off-swan', name: 'Swan Song', setCode: 'CMM', setName: 'Commander Masters', collectorNumber: '123', releasedAt: '2023-08-04', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '9.50', usd: '11.00' } },
  { id: 'off-remora', name: 'Mystic Remora', setCode: 'DMR', setName: 'Dominaria Remastered', collectorNumber: '59', releasedAt: '2023-01-13', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '7.00', usd: '8.50' } },
  { id: 'off-esper', name: 'Esper Sentinel', setCode: 'MH2', setName: 'Modern Horizons 2', collectorNumber: '12', releasedAt: '2021-06-18', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '18.00', usd: '21.00' } },
  { id: 'off-boseiju', name: 'Boseiju, Who Endures', setCode: 'NEO', setName: 'Kamigawa: Neon Dynasty', collectorNumber: '266', releasedAt: '2022-02-18', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '28.00', usd: '32.00' } },
  { id: 'off-fierce', name: 'Fierce Guardianship', setCode: 'CMM', setName: 'Commander Masters', collectorNumber: '94', releasedAt: '2023-08-04', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '34.00', usd: '39.00' } },
  { id: 'off-rhystic', name: 'Rhystic Study', setCode: 'WOT', setName: 'Enchanting Tales', collectorNumber: '25', releasedAt: '2023-09-08', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '38.00', usd: '43.00' } },
  { id: 'off-tithe', name: 'Smothering Tithe', setCode: 'WOT', setName: 'Enchanting Tales', collectorNumber: '13', releasedAt: '2023-09-08', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '35.00', usd: '40.00' } },
  { id: 'off-tutor', name: 'Demonic Tutor', setCode: 'CMM', setName: 'Commander Masters', collectorNumber: '150', releasedAt: '2023-08-04', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '42.00', usd: '46.00' } },
  { id: 'off-swat', name: 'Deflecting Swat', setCode: 'CMM', setName: 'Commander Masters', collectorNumber: '214', releasedAt: '2023-08-04', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '60.00', usd: '66.00' } },
  { id: 'off-rift', name: 'Cyclonic Rift', setCode: 'RVR', setName: 'Ravnica Remastered', collectorNumber: '40', releasedAt: '2024-01-12', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '30.00', usd: '34.00' } },
  { id: 'off-tomb', name: 'Ancient Tomb', setCode: 'TMP', setName: 'Tempest', collectorNumber: '315', releasedAt: '1997-10-14', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '95.00', usd: '105.00' } },
  { id: 'off-fetch1', name: 'Misty Rainforest', setCode: 'MH2', setName: 'Modern Horizons 2', collectorNumber: '250', releasedAt: '2021-06-18', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '24.00', usd: '27.00' } },
  { id: 'off-fetch2', name: 'Scalding Tarn', setCode: 'MH2', setName: 'Modern Horizons 2', collectorNumber: '254', releasedAt: '2021-06-18', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '26.00', usd: '29.00' } },
  { id: 'off-survival', name: 'Survival of the Fittest', setCode: 'EXO', setName: 'Exodus', collectorNumber: '129', releasedAt: '1998-06-15', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '180.00', usd: '210.00' } },
  { id: 'off-intuition', name: 'Intuition', setCode: 'TMP', setName: 'Tempest', collectorNumber: '70', releasedAt: '1997-10-14', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '140.00', usd: '160.00' } },
  { id: 'off-serra', name: "Serra's Sanctum", setCode: 'USG', setName: "Urza's Saga", collectorNumber: '325', releasedAt: '1998-10-12', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '165.00', usd: '190.00' } },
  { id: 'off-yawg', name: "Yawgmoth's Will", setCode: 'USG', setName: "Urza's Saga", collectorNumber: '171', releasedAt: '1998-10-12', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '150.00', usd: '175.00' } },
  { id: 'off-earthcraft', name: 'Earthcraft', setCode: 'TMP', setName: 'Tempest', collectorNumber: '222', releasedAt: '1997-10-14', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '95.00', usd: '110.00' } },
  { id: 'off-aluren', name: 'Aluren', setCode: 'TMP', setName: 'Tempest', collectorNumber: '213', releasedAt: '1997-10-14', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '48.00', usd: '56.00' } },
  { id: 'off-treachery', name: 'Treachery', setCode: 'UDS', setName: "Urza's Destiny", collectorNumber: '50', releasedAt: '1999-06-07', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '38.00', usd: '45.00' } },
  { id: 'off-palin', name: 'Palinchron', setCode: 'ULG', setName: "Urza's Legacy", collectorNumber: '38', releasedAt: '1999-02-15', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '28.00', usd: '34.00' } },
  // cEDH meta staples fallback (offline)
  { id: 'off-petal', name: 'Lotus Petal', setCode: 'TMP', setName: 'Tempest', collectorNumber: '294', releasedAt: '1997-10-14', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '15.00', usd: '18.00' } },
  { id: 'off-misstep', name: 'Mental Misstep', setCode: 'NPH', setName: 'New Phyrexia', collectorNumber: '38', releasedAt: '2011-05-13', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '5.50', usd: '7.00' } },
  { id: 'off-thoracle', name: "Thassa's Oracle", setCode: 'THB', setName: 'Theros Beyond Death', collectorNumber: '73', releasedAt: '2020-01-24', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '16.00', usd: '19.00' } },
  { id: 'off-breach', name: 'Underworld Breach', setCode: 'THB', setName: 'Theros Beyond Death', collectorNumber: '161', releasedAt: '2020-01-24', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '14.00', usd: '16.00' } },
  { id: 'off-silence', name: 'Silence', setCode: 'M14', setName: 'Magic 2014', collectorNumber: '35', releasedAt: '2013-07-19', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '8.50', usd: '10.00' } },
  { id: 'off-bowmasters', name: 'Orcish Bowmasters', setCode: 'LTR', setName: 'Tales of Middle-earth', collectorNumber: '103', releasedAt: '2023-06-23', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '32.00', usd: '38.00' } },
  { id: 'off-vtutor', name: 'Vampiric Tutor', setCode: 'DMR', setName: 'Dominaria Remastered', collectorNumber: '108', releasedAt: '2023-01-13', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '36.00', usd: '42.00' } },
  { id: 'off-fon', name: 'Force of Negation', setCode: '2X2', setName: 'Double Masters 2022', collectorNumber: '50', releasedAt: '2022-07-08', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '42.00', usd: '48.00' } },
  { id: 'off-fow', name: 'Force of Will', setCode: 'DMR', setName: 'Dominaria Remastered', collectorNumber: '50', releasedAt: '2023-01-13', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '58.00', usd: '66.00' } },
  { id: 'off-cmox', name: 'Chrome Mox', setCode: '2XM', setName: 'Double Masters', collectorNumber: '240', releasedAt: '2020-08-07', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '72.00', usd: '84.00' } },
  { id: 'off-moxopal', name: 'Mox Opal', setCode: '2XM', setName: 'Double Masters', collectorNumber: '275', releasedAt: '2020-08-07', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '78.00', usd: '92.00' } },
  { id: 'off-gdrake', name: 'Gilded Drake', setCode: 'USG', setName: "Urza's Saga", collectorNumber: '76', releasedAt: '1998-10-12', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '135.00', usd: '160.00' } },
  { id: 'off-wheel', name: 'Wheel of Fortune', setCode: '3ED', setName: 'Revised Edition', collectorNumber: '185', releasedAt: '1994-04-11', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '245.00', usd: '280.00' } },
  { id: 'off-monolith', name: 'Grim Monolith', setCode: 'ULG', setName: "Urza's Legacy", collectorNumber: '126', releasedAt: '1999-02-15', reserved: true, imageSmall: '', imageNormal: '', prices: { eur: '295.00', usd: '330.00' } },
];

export const OFFLINE_1V1_STAPLES = [
  { id: 'off1-bolt', name: 'Lightning Bolt', setCode: 'CLB', setName: "Battle for Baldur's Gate", collectorNumber: '401', releasedAt: '2022-06-10', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '1.50', usd: '2.00' } },
  { id: 'off1-push', name: 'Fatal Push', setCode: '2XM', setName: 'Double Masters', collectorNumber: '93', releasedAt: '2020-08-07', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '2.50', usd: '3.00' } },
  { id: 'off1-thought', name: 'Thoughtseize', setCode: '2XM', setName: 'Double Masters', collectorNumber: '109', releasedAt: '2020-08-07', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '14.00', usd: '16.00' } },
  { id: 'off1-solitude', name: 'Solitude', setCode: 'MH2', setName: 'Modern Horizons 2', collectorNumber: '32', releasedAt: '2021-06-18', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '18.00', usd: '21.00' } },
  { id: 'off1-ragavan', name: 'Ragavan, Nimble Pilferer', setCode: 'MH2', setName: 'Modern Horizons 2', collectorNumber: '138', releasedAt: '2021-06-18', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '32.00', usd: '36.00' } },
  { id: 'off1-ring', name: 'The One Ring', setCode: 'LTR', setName: 'Tales of Middle-earth', collectorNumber: '246', releasedAt: '2023-06-23', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '58.00', usd: '65.00' } },
  { id: 'off1-sheoldred', name: 'Sheoldred, the Apocalypse', setCode: 'DMU', setName: 'Dominaria United', collectorNumber: '107', releasedAt: '2022-09-09', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '64.00', usd: '72.00' } },
  { id: 'off1-fon', name: 'Force of Negation', setCode: '2X2', setName: 'Double Masters 2022', collectorNumber: '50', releasedAt: '2022-07-08', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '42.00', usd: '48.00' } },
  { id: 'off1-boseiju', name: 'Boseiju, Who Endures', setCode: 'NEO', setName: 'Kamigawa: Neon Dynasty', collectorNumber: '266', releasedAt: '2022-02-18', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '28.00', usd: '32.00' } },
  { id: 'off1-tarn', name: 'Scalding Tarn', setCode: 'MH2', setName: 'Modern Horizons 2', collectorNumber: '254', releasedAt: '2021-06-18', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '26.00', usd: '29.00' } },
  { id: 'off1-snuff', name: 'Snuff Out', setCode: 'MMQ', setName: 'Mercadian Masques', collectorNumber: '162', releasedAt: '1999-10-04', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '8.50', usd: '10.00' } },
  { id: 'off1-bow', name: 'Orcish Bowmasters', setCode: 'LTR', setName: 'Tales of Middle-earth', collectorNumber: '103', releasedAt: '2023-06-23', reserved: false, imageSmall: '', imageNormal: '', prices: { eur: '32.00', usd: '38.00' } },
];

export const CONDITIONS = [
  ['MT', 'MT · Mint'],
  ['NM', 'NM · Near Mint'],
  ['EX', 'EX · Excellent'],
  ['GD', 'GD · Good'],
  ['LP', 'LP · Light Played'],
  ['PL', 'PL · Played'],
  ['PO', 'PO · Poor'],
];

export const SEALED_PRESETS = {
  play: { name: 'Sobre Play', cost: 3.4, market: 5.5 },
  collector: { name: 'Sobre Collector', cost: 17.5, market: 26.0 },
  bundle: { name: 'Bundle', cost: 30.0, market: 45.0 },
};

export const SF_ICON_PATHS = {
  voucher:
    '<rect x="1.5" y="3.5" width="13" height="9" rx="1.6"/><path d="M5.5 3.5v9M1.5 8h1.5M13 8h1.5" stroke-linecap="round"/>',
  sealed:
    '<path d="M8 1.8 13.5 4.8v6.4L8 14.2l-5.5-3V4.8L8 1.8Z" stroke-linejoin="round"/><path d="M2.5 4.8 8 7.8l5.5-3M8 7.8v6.4" stroke-linejoin="round"/>',
  raffle:
    '<rect x="2.5" y="2.5" width="11" height="11" rx="2"/><circle cx="5.5" cy="5.5" r="0.8" fill="currentColor" stroke="none"/><circle cx="10.5" cy="5.5" r="0.8" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="0.8" fill="currentColor" stroke="none"/><circle cx="5.5" cy="10.5" r="0.8" fill="currentColor" stroke="none"/><circle cx="10.5" cy="10.5" r="0.8" fill="currentColor" stroke="none"/>',
  star:
    '<path d="M8 2l1.8 3.7 4 .6-2.9 2.8.7 4L8 11.2 4.4 13.1l.7-4-2.9-2.8 4-.6L8 2Z" stroke-linejoin="round"/>',
  alert:
    '<path d="M8 2.2 14.2 13H1.8L8 2.2Z" stroke-linejoin="round"/><path d="M8 6.4v3.2M8 11.4h.01" stroke-linecap="round"/>',
  bulb:
    '<path d="M6 12.2h4M6.6 14h2.8M8 2a4.2 4.2 0 0 0-2.5 7.6c.5.4.8 1 .8 1.6v.3h3.4v-.3c0-.6.3-1.2.8-1.6A4.2 4.2 0 0 0 8 2Z" stroke-linecap="round" stroke-linejoin="round"/>',
};

export function sfIcon(name) {
  const path = SF_ICON_PATHS[name] || SF_ICON_PATHS.star;
  return `<svg class="sf-svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">${path}</svg>`;
}

export function makeId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function parseNumInput(el) {
  const raw = String(el?.value ?? '').trim();
  if (raw === '') return null;
  const n = Number(raw.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function parseQtyInput(el) {
  const n = parseNumInput(el);
  return n !== null && n >= 1 ? Math.floor(n) : 1;
}
