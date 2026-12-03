#!/usr/bin/env node
/**
 * OPT-1.7 Cleanup Script: Remove legacy `logoBase64` from `form_templates/*`
 * (Centralized logo is now stored in `hotel_config/main.hotelLogoBase64`).
 *
 * - Default mode is `--mode=dryrun` (Read-Only check).
 * - To execute on Emulator: `--target=emulator --confirm=true`
 * - To execute on Production (after M1 approval): `--target=production --confirm=true`
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();
const args = process.argv.slice(2);
const targetArg = args.find((a) => a.startsWith('--target='))?.split('=')[1] || 'dryrun';
const confirmArg = args.find((a) => a.startsWith('--confirm='))?.split('=')[1] || 'false';

if (targetArg === 'dryrun') {
  const snapPath = path.resolve(rootDir, 'backups/prod_snapshot_2026-12-03/core_data.json');
  const core = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
  const templates = core.collections?.form_templates || {};
  for (const [id, data] of Object.entries(templates)) {
    const size = Buffer.byteLength(JSON.stringify(data), 'utf8');
    console.log(`[DRY-RUN] form_templates/${id}: size=${size}B, hasLogoBase64=${Boolean(data.logoBase64)}`);
  }
  process.exit(0);
}

if (confirmArg !== 'true') {
  throw new Error('Cleanup requires --confirm=true');
}

const appMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/app/dist/index.mjs')).href);
const authMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/auth/dist/index.mjs')).href);
const fsMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/firestore/dist/index.mjs')).href);

let db;
if (targetArg === 'emulator') {
  const app = appMod.initializeApp({ apiKey: 'demo-api-key', projectId: 'likefamilypms' }, 'CleanTplEmu');
  const auth = authMod.getAuth(app);
  authMod.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  db = fsMod.getFirestore(app);
  fsMod.connectFirestoreEmulator(db, '127.0.0.1', 8080);
  await authMod.signInWithEmailAndPassword(auth, 'ducphuong84@gmail.com', 'DemoSa#2026');
} else {
  const envText = fs.readFileSync(path.resolve(rootDir, '.env'), 'utf8');
  const env = {};
  for (const line of envText.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  const app = appMod.initializeApp(
    {
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: env.VITE_FIREBASE_APP_ID,
    },
    'CleanTplProd'
  );
  const auth = authMod.getAuth(app);
  db = fsMod.getFirestore(app);
  await authMod.signInWithEmailAndPassword(auth, process.env.CLEANUP_AUTH_EMAIL, process.env.CLEANUP_AUTH_PWD);
}

const snap = await fsMod.getDocs(fsMod.collection(db, 'form_templates'));
let cleaned = 0;
for (const d of snap.docs) {
  const data = d.data();
  if (data.logoBase64) {
    await fsMod.updateDoc(fsMod.doc(db, 'form_templates', d.id), {
      logoBase64: fsMod.deleteField(),
    });
    cleaned++;
    console.log(`Cleaned legacy logoBase64 from form_templates/${d.id}`);
  }
}
console.log(`CLEANUP_FORM_TEMPLATES_COMPLETE: cleaned=${cleaned}`);
process.exit(0);
