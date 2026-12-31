import crypto from 'node:crypto';
import QRCode from 'qrcode';

// 31 unambiguous uppercase chars (excludes 0, O, 1, I, L) -> >887M combinations at length 6
export const JOIN_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const JOIN_CODE_LENGTH = 6;

const JOIN_CODE_RE = new RegExp(`^[${JOIN_CODE_ALPHABET}]{${JOIN_CODE_LENGTH}}$`);

export function generateRandomJoinCode(length = JOIN_CODE_LENGTH) {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += JOIN_CODE_ALPHABET[crypto.randomInt(0, JOIN_CODE_ALPHABET.length)];
  }
  return out;
}

export function isValidJoinCode(code) {
  return typeof code === 'string' && JOIN_CODE_RE.test(code);
}

export function formatJoinCode(code) {
  const clean = normalizeJoinCode(code);
  if (!clean) return '';
  return `${clean.slice(0, 3)}-${clean.slice(3)}`;
}

/**
 * Extracts and normalizes a canonical 6-char tournament join code from:
 * - Plain code with/without dash or whitespace ("k7m-9p2", "K7M 9P2", "K7M9P2")
 * - Prefixed payload ("TOPCUT:K7M9P2")
 * - Full URL ("https://example.com/play?code=K7M9P2" or "?join=K7M9P2")
 */
export function normalizeJoinCode(raw) {
  if (typeof raw !== 'string') return '';
  let text = raw.trim();
  if (!text) return '';

  if (/^https?:\/\//i.test(text)) {
    try {
      const parsed = new URL(text);
      const param = parsed.searchParams.get('code') || parsed.searchParams.get('join') || '';
      if (param) text = param;
    } catch {
      return '';
    }
  } else if (/^topcut:/i.test(text)) {
    text = text.replace(/^topcut:(?:join\/)?/i, '');
  } else if (text.includes('code=') || text.includes('join=')) {
    const m = text.match(/[?&](?:code|join)=([^&#]+)/i);
    if (m) text = decodeURIComponent(m[1]);
  }

  const clean = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return JOIN_CODE_RE.test(clean) ? clean : '';
}

export function buildJoinQrPayload(code, origin = '') {
  const clean = normalizeJoinCode(code);
  if (!clean) throw new Error('Código de torneo inválido');
  const trimmedOrigin = String(origin || '').trim().replace(/\/+$/, '');
  if (trimmedOrigin && /^https?:\/\/[^/\s]+$/i.test(trimmedOrigin)) {
    return `${trimmedOrigin}/play?code=${clean}`;
  }
  return `TOPCUT:${clean}`;
}

export async function buildJoinQrSvg(payload) {
  return QRCode.toString(String(payload || ''), {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 2,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
}
