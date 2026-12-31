import crypto from 'node:crypto';
import { isValidEmail, normalizeEmail } from './admin-metrics.mjs';

export const STORE_VERIFICATION_LEVELS = Object.freeze([
  'unverified',
  'owner_verified',
  'business_verified',
  'payouts_enabled',
]);

export const STORE_VERIFICATION_STATUSES = Object.freeze([
  'none',
  'pending_review',
  'approved',
  'rejected',
]);

export const STORE_VERIFICATION_METHODS = Object.freeze([
  'google_phone',
  'domain_email',
  'social_dm',
]);

export const STORE_SUBSCRIPTION_TIERS = Object.freeze(['free', 'medium', 'pro']);

export const STORE_ROLES = Object.freeze(['owner', 'event_manager']);

export const SOCIAL_PLATFORMS = Object.freeze(['instagram', 'facebook']);

export const FREE_EMAIL_DOMAINS = Object.freeze(
  new Set([
    'gmail.com',
    'googlemail.com',
    'hotmail.com',
    'hotmail.es',
    'outlook.com',
    'outlook.es',
    'live.com',
    'yahoo.com',
    'yahoo.es',
    'icloud.com',
    'me.com',
    'proton.me',
    'protonmail.com',
    'gmx.com',
    'aol.com',
    'msn.com',
    'ymail.com',
    'mail.com',
  ])
);

const LEVEL_TO_TIER = {
  unverified: 0,
  owner_verified: 1,
  business_verified: 2,
  payouts_enabled: 3,
};

const LEVEL_TO_PROGRESS = {
  unverified: 25,
  owner_verified: 50,
  business_verified: 75,
  payouts_enabled: 100,
};

const IP_HOST_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const SOCIAL_HANDLE_RE = /^[a-zA-Z0-9._-]{1,64}$/;

function makeHttpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function normalizeVerificationLevel(level) {
  const val = String(level || '').trim().toLowerCase();
  return STORE_VERIFICATION_LEVELS.includes(val) ? val : 'unverified';
}

export function verificationLevelToTier(level) {
  return LEVEL_TO_TIER[normalizeVerificationLevel(level)] ?? 0;
}

export function computeVerificationProgressPct(storeOrLevel) {
  if (!storeOrLevel) return 0;
  const level =
    typeof storeOrLevel === 'string'
      ? storeOrLevel
      : storeOrLevel.verificationLevel;
  if (!level) return typeof storeOrLevel === 'object' ? 25 : 0;
  return LEVEL_TO_PROGRESS[normalizeVerificationLevel(level)] ?? 25;
}

export function computePublicVerificationMeta(orgDoc = {}) {
  const isStore = Boolean(
    orgDoc?.storeId || String(orgDoc?.type || '').trim().toLowerCase() === 'store'
  );
  const verificationLevel = normalizeVerificationLevel(orgDoc?.verificationLevel);
  const verificationTier = verificationLevelToTier(verificationLevel);

  let verificationBadgeLabel;
  if (isStore) {
    if (verificationTier === 3) verificationBadgeLabel = 'Tienda oficial · Tier 3';
    else if (verificationTier === 2) verificationBadgeLabel = 'Tienda verificada · Tier 2';
    else if (verificationTier === 1) verificationBadgeLabel = 'Tienda verificada · Tier 1';
    else verificationBadgeLabel = 'Tienda sin verificar · Tier 0';
  } else {
    verificationBadgeLabel =
      verificationTier >= 1 ? 'Organizador verificado' : 'Organizador sin verificar';
  }

  return {
    isStore,
    verificationLevel,
    verificationTier,
    verificationBadgeLabel,
  };
}

export function normalizeStoreAddress(raw, { strict = false } = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const street = String(src.street ?? '').trim().slice(0, 160);
  const postalCode = String(src.postalCode ?? '').trim().slice(0, 24);
  const city = String(src.city ?? '').trim().slice(0, 80);
  const province = String(src.province ?? '').trim().slice(0, 80);
  const country = String(src.country ?? '').trim().slice(0, 80);
  const placeId = String(src.placeId ?? '').trim().slice(0, 200);

  const rawLat = src.lat;
  const rawLng = src.lng;
  const parsedLat = rawLat === '' || rawLat === null || rawLat === undefined ? null : Number(rawLat);
  const parsedLng = rawLng === '' || rawLng === null || rawLng === undefined ? null : Number(rawLng);
  const lat = Number.isFinite(parsedLat) ? parsedLat : null;
  const lng = Number.isFinite(parsedLng) ? parsedLng : null;

  if (strict) {
    if (!street) throw makeHttpError(400, 'La calle y número son obligatorios.');
    if (!postalCode) throw makeHttpError(400, 'El código postal es obligatorio.');
    if (!city) throw makeHttpError(400, 'La ciudad es obligatoria.');
    if (!province) throw makeHttpError(400, 'La provincia es obligatoria.');
    if (!country) throw makeHttpError(400, 'El país es obligatorio.');
  }

  const providedFormatted = String(src.formattedAddress ?? '').trim().slice(0, 300);
  const computedFormatted = [street, postalCode, city, province, country]
    .filter(Boolean)
    .join(', ')
    .slice(0, 300);

  return {
    street,
    postalCode,
    city,
    province,
    country,
    placeId,
    lat,
    lng,
    formattedAddress: providedFormatted || computedFormatted,
  };
}

export function extractWebsiteDomain(rawUrl) {
  const input = String(rawUrl || '').trim();
  if (!input) throw makeHttpError(400, 'La web oficial de la tienda es obligatoria.');
  const candidate = /^https?:\/\//i.test(input) ? input : `https://${input}`;
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw makeHttpError(400, 'La URL de la web no es válida.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw makeHttpError(400, 'La URL de la web debe usar http o https.');
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (
    !hostname ||
    hostname === 'localhost' ||
    !hostname.includes('.') ||
    IP_HOST_RE.test(hostname) ||
    hostname.startsWith('[')
  ) {
    throw makeHttpError(400, 'Introduce un dominio web público válido (ej. mitienda.es).');
  }
  return {
    websiteUrl: parsed.origin + (parsed.pathname === '/' ? '' : parsed.pathname),
    domain: hostname,
  };
}

export function validateDomainEmailMatch(websiteUrl, rawEmail) {
  const { websiteUrl: normalizedUrl, domain: siteDomain } = extractWebsiteDomain(websiteUrl);
  const email = normalizeEmail(rawEmail);
  if (!isValidEmail(email)) {
    throw makeHttpError(400, 'Introduce un correo electrónico válido.');
  }
  const emailDomain = email.split('@')[1] || '';
  if (FREE_EMAIL_DOMAINS.has(emailDomain)) {
    throw makeHttpError(
      400,
      'Esta vía requiere un correo con dominio propio (no Gmail, Outlook, Yahoo, etc.). Si usas un correo genérico, verifica por Teléfono oficial o Mensaje directo en redes sociales.'
    );
  }
  const matches = emailDomain === siteDomain || emailDomain.endsWith(`.${siteDomain}`);
  if (!matches) {
    throw makeHttpError(
      400,
      `El correo (@${emailDomain}) debe pertenecer al dominio de la web oficial (${siteDomain}).`
    );
  }
  return {
    websiteUrl: normalizedUrl,
    email,
    domain: siteDomain,
  };
}

export function normalizePhoneNumber(raw) {
  const compact = String(raw || '').trim().replace(/[\s().-]+/g, '');
  if (!/^\+?\d{7,15}$/.test(compact)) {
    throw makeHttpError(400, 'Introduce un número de teléfono válido (entre 7 y 15 dígitos).');
  }
  return compact;
}

export function normalizeSocialHandle(raw) {
  const cleaned = String(raw || '').trim().replace(/^@+/, '');
  if (!SOCIAL_HANDLE_RE.test(cleaned)) {
    throw makeHttpError(
      400,
      'Introduce un usuario de red social válido (letras, números, punto, guion o guion bajo).'
    );
  }
  return `@${cleaned}`;
}

export function generateNumericOtpCode() {
  return String(crypto.randomInt(100000, 1000000));
}

export function generateSocialDmCode() {
  return `VER-${crypto.randomInt(1000, 10000)}`;
}

export function hashVerificationCode(code) {
  return crypto
    .createHash('sha256')
    .update(String(code || '').trim())
    .digest('hex');
}

export async function deliverDomainVerificationEmail({
  email,
  code,
  storeName,
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const apiKey = String(env?.RESEND_API_KEY || '').trim();
  if (!apiKey || typeof fetchImpl !== 'function') {
    return {
      delivered: false,
      provider: 'unconfigured',
      setupHint: 'Configura RESEND_API_KEY y EMAIL_FROM en Cloud Run para envío automático.',
    };
  }
  const from = String(env?.EMAIL_FROM || 'TopCut <no-reply@topcut.app>').trim();
  const resp = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [email],
      subject: `Código de verificación para ${storeName || 'tu tienda'}`,
      text: `Tu código de verificación de titularidad en TopCut es: ${code}. Caduca en 30 minutos.`,
    }),
  });
  if (!resp.ok) {
    throw makeHttpError(502, 'No se pudo enviar el correo de verificación en este momento.');
  }
  return { delivered: true, provider: 'resend' };
}

export async function deliverSmsVerificationCode({
  phone,
  code,
  storeName,
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const sid = String(env?.TWILIO_ACCOUNT_SID || '').trim();
  const token = String(env?.TWILIO_AUTH_TOKEN || '').trim();
  const from = String(env?.TWILIO_FROM_NUMBER || '').trim();
  if (!sid || !token || !from || typeof fetchImpl !== 'function') {
    return {
      delivered: false,
      provider: 'unconfigured',
      setupHint:
        'Configura TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN y TWILIO_FROM_NUMBER en Cloud Run para envío SMS automático.',
    };
  }
  const auth = Buffer.from(`${sid}:${token}`).toString('base64');
  const body = new URLSearchParams({
    To: phone,
    From: from,
    Body: `TopCut: tu código para verificar ${storeName || 'tu tienda'} es ${code} (caduca en 15 min).`,
  });
  const resp = await fetchImpl(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    }
  );
  if (!resp.ok) {
    throw makeHttpError(502, 'No se pudo enviar el SMS de verificación en este momento.');
  }
  return { delivered: true, provider: 'twilio' };
}
