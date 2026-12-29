#!/usr/bin/env node
/**
 * Bootstrap local CLI para dar de alta el primer Super Administrador (owner)
 * o añadir administradores en Cloud Firestore sin guardar emails en el código.
 *
 * Uso:
 *   node scripts/bootstrap-admin.mjs --email=admin@dominio.com [--role=owner] [--name="Propietario"] [--project=tournament-calc-mtg] [--dry-run]
 */
import { ADMIN_ROLES, isValidEmail, normalizeEmail } from '../lib/admin-metrics.mjs';

function parseArgs(argv) {
  const out = {
    email: process.env.ADMIN_EMAIL || '',
    role: process.env.ADMIN_ROLE || 'owner',
    name: process.env.ADMIN_NAME || '',
    project: process.env.GOOGLE_CLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || '',
    dryRun: false,
  };
  for (const arg of argv) {
    if (arg === '--dry-run') {
      out.dryRun = true;
    } else if (arg.startsWith('--email=')) {
      out.email = arg.slice('--email='.length);
    } else if (arg.startsWith('--role=')) {
      out.role = arg.slice('--role='.length);
    } else if (arg.startsWith('--name=')) {
      out.name = arg.slice('--name='.length);
    } else if (arg.startsWith('--project=')) {
      out.project = arg.slice('--project='.length);
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const email = normalizeEmail(args.email);
const role = String(args.role || 'owner').toLowerCase();

if (!isValidEmail(email)) {
  console.error('Error: indica un email de Google válido con --email=tu@dominio.com');
  process.exit(1);
}
if (!ADMIN_ROLES.includes(role)) {
  console.error(`Error: rol inválido "${role}". Roles válidos: ${ADMIN_ROLES.join(', ')}`);
  process.exit(1);
}

if (args.dryRun) {
  console.log(
    JSON.stringify(
      {
        dryRun: true,
        project: args.project || '(por defecto ADC)',
        adminUser: { email, role, displayName: args.name || '' },
      },
      null,
      2
    )
  );
  process.exit(0);
}

const { createFirestoreStore } = await import('../db/firestore.mjs');
const store = createFirestoreStore({ projectId: args.project || undefined });
const conn = await store.connectFirestore();
if (!conn.connected) {
  console.error(`Error conectando a Firestore: ${conn.error || 'desconocido'}`);
  process.exit(1);
}

try {
  const admin = await store.upsertAdminUser({
    email,
    role,
    displayName: args.name,
    addedBy: 'cli:bootstrap-admin',
  });
  await store.appendAdminAuditLog({
    action: 'admin.bootstrapped',
    actorEmail: 'cli:bootstrap-admin',
    actorRole: 'system',
    target: email,
    details: { role },
  });
  console.log(`OK: administrador guardado en adminUsers/${admin.id} (${admin.email}, rol=${admin.role}).`);
} finally {
  await store.closeMongo();
}
