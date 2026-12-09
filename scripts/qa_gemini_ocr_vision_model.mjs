import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();

if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8080') {
  throw new Error(
    `BLOCKED: FIRESTORE_EMULATOR_HOST must be '127.0.0.1:8080' (got '${process.env.FIRESTORE_EMULATOR_HOST || ''}'). Never run QA against Production!`
  );
}

const appMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/app/dist/index.mjs')).href);
const authMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/auth/dist/index.mjs')).href);
const fsMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/firebase/firestore/dist/index.mjs')).href);
const pwMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/playwright-core/index.mjs')).href);
const { chromium } = pwMod;

const emuConfig = { apiKey: 'demo-api-key', authDomain: 'likefamilypms.firebaseapp.com', projectId: 'likefamilypms' };
const appSa = appMod.initializeApp(emuConfig, 'OcrFixQaSa');
const authSa = authMod.getAuth(appSa);
authMod.connectAuthEmulator(authSa, 'http://127.0.0.1:9099', { disableWarnings: true });
const dbSa = fsMod.getFirestore(appSa);
fsMod.connectFirestoreEmulator(dbSa, '127.0.0.1', 8080);

const fullPerms = {
  canViewFinance: true, canViewProfit: true, canCreateBooking: true, canCheckInOut: true, canCancelBooking: true,
  canManageHousekeeping: true, canManageOta: true, canManageConfig: true, canManageStaff: true,
  canExportReports: true, canCollectPayment: true, canAddExpense: true, canEditPrice: true, canUndoAction: true,
};

const saCred = await authMod.createUserWithEmailAndPassword(authSa, 'ducphuong84@gmail.com', 'DemoSa#2026');
await fsMod.setDoc(fsMod.doc(dbSa, 'system_meta', 'bootstrap'), {
  adminInitialized: true, superAdminUid: saCred.user.uid, ownerUid: saCred.user.uid,
  superAdminEmail: 'ducphuong84@gmail.com', initializedAt: new Date().toISOString(),
});
await fsMod.setDoc(fsMod.doc(dbSa, 'staff_users', saCred.user.uid), {
  uid: saCred.user.uid, username: 'ducphuong84', email: 'ducphuong84@gmail.com',
  fullName: 'SuperAdmin Gốc', phone: '', role: 'superadmin', authSource: 'firebase_superadmin',
  isActive: true, permissions: fullPerms, createdAt: new Date().toISOString(),
});

// Seed poisoned preferredModel = gemini-3.1-flash-image
await fsMod.setDoc(fsMod.doc(dbSa, 'system_config', 'global_settings'), {
  geminiApiKeys: [{ key: 'AIzaSyTestKey1234567890', label: 'QA Key', enabled: true }],
  preferredModel: 'gemini-3.1-flash-image',
  updatedAt: new Date().toISOString(),
  updatedBy: 'seed',
});

const backup = JSON.parse(fs.readFileSync(path.resolve(rootDir, 'backups/firestore_backup_pre_golive_2026-11-28.json'), 'utf8'));
for (const col of ['hotel_config', 'form_templates', 'room_types', 'rooms']) {
  for (const [docId, data] of Object.entries(backup.collections[col] || {})) {
    await fsMod.setDoc(fsMod.doc(dbSa, col, docId), data);
  }
}

const today = new Date().toISOString().slice(0, 10);
const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
await fsMod.setDoc(fsMod.doc(dbSa, 'bookings', 'ocr_bk_1'), {
  id: 'ocr_bk_1',
  bookingCode: 'LIK00999',
  roomId: 'room_201',
  roomNumber: '201',
  roomTypeId: 'rt_dbl_balk',
  roomTypeName: 'Phòng Đôi Ban Công',
  bookingMode: 'daily',
  status: 'in_house',
  source: 'walk_in',
  checkIn: today,
  checkOut: tomorrow,
  nights: 1,
  primaryGuestId: 'g_ocr_1',
  primaryGuestName: 'Guest OCR QA',
  primaryGuestNormalizedName: 'guest ocr qa',
  grossRoomTotal: 500000,
  serviceTotal: 0,
  hourlySurcharge: 0,
  depositPaid: 0,
  guestPaid: 0,
  paymentMethod: 'cash',
  otaSettlementStatus: 'not_applicable',
  dailyRates: [{ date: today, rate: 500000 }],
  services: [],
  occupantCount: 1,
  occupants: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
});

const PORT = 4195;
const viteProc = spawn(
  process.execPath,
  [path.resolve(rootDir, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  {
    cwd: rootDir,
    env: { ...process.env, VITE_USE_FIREBASE_EMULATOR: 'true' },
    stdio: ['ignore', 'pipe', 'pipe'],
  }
);
let ready = false;
for (let i = 0; i < 40; i++) {
  try {
    if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) {
      ready = true;
      break;
    }
  } catch {}
  await new Promise((r) => setTimeout(r, 500));
}
if (!ready) {
  viteProc.kill();
  throw new Error('Vite dev server failed to start');
}

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
  args: ['--no-sandbox', '--disable-gpu'],
});

const consoleErrors = [];
const pageErrors = [];
const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERTION_FAILED: ${msg}`);
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('status of 429')) {
      consoleErrors.push(m.text());
    }
  });
  page.on('pageerror', (e) => pageErrors.push(e.message));

  const calledGenerateModels = [];
  let mode = 'normal'; // 'normal' | 'fallback_429' | 'all_429'

  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/v1beta/models?') && route.request().method() === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          models: [
            { name: 'models/gemini-3.1-flash-image', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-2.0-flash', supportedGenerationMethods: ['generateContent'] },
          ],
        }),
      });
    }
    const mMatch = url.match(/\/v1beta\/models\/([^:]+):generateContent/);
    const model = mMatch ? decodeURIComponent(mMatch[1]) : 'unknown';
    calledGenerateModels.push(model);

    if (model.includes('image')) {
      return route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({ error: { message: 'Quota exceeded: limit: 0, model: ' + model } }),
      });
    }

    if (mode === 'all_429' || (mode === 'fallback_429' && model === 'gemini-2.5-flash')) {
      return route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({ error: { message: `Quota exceeded for ${model}` } }),
      });
    }

    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    idNumber: '751234567',
                    visaNumber: 'EV998877',
                    fullName: 'SOLGALOVA VERONIKA',
                    dob: '1990-05-12',
                    gender: 'Nữ',
                    nationality: 'RUS',
                    entryDate: today,
                    stayPermitExpiryDate: '2026-11-15',
                    stayPermitSource: 'entry_stamp',
                    confidenceNote: 'Đọc từ dấu mộc nhập cảnh',
                  }),
                },
              ],
            },
          },
        ],
      }),
    });
  });

  // Poison localStorage with old gemini-3.1-flash-image before loading app
  await page.addInitScript(() => {
    localStorage.setItem('lfpms_gemini_last_working_model', 'gemini-3.1-flash-image');
  });

  await page.goto(`http://127.0.0.1:${PORT}/superadmin`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('input[type="password"]', { timeout: 20000 });
  await page.locator('input[type="email"], input[type="text"]').first().fill('ducphuong84@gmail.com');
  await page.locator('input[type="password"]').first().fill('DemoSa#2026');
  await page.locator('button[type="submit"]').first().click();
  await page.waitForSelector('header h1', { timeout: 20000 });
  await page.waitForTimeout(700);

  // Test A: Settings -> Gemini tab -> Test API recommends gemini-2.5-flash
  await page.getByRole('button', { name: 'Cài đặt & Sao lưu' }).first().click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /Gemini/i }).first().click();
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: /Kiểm tra kết nối/i }).first().click();
  await page.waitForTimeout(600);
  const settingsText = await page.locator('main').innerText();
  assert(
    settingsText.includes('gemini-2.5-flash') && !settingsText.includes('Model đề xuất: gemini-3.1-flash-image'),
    `Test API must recommend gemini-2.5-flash, got: ${settingsText}`
  );

  // Test B: Open booking LIK00999 from Đơn, Đoàn & ASM -> Khách & OCR -> upload sample image -> Run OCR
  await page.getByRole('button', { name: /Đơn, Đoàn/i }).first().click();
  await page.waitForTimeout(600);
  await page.locator('tr', { hasText: 'LIK00999' }).first().click();
  await page.waitForSelector('[data-testid="booking-detail-tab-occupants"]', { timeout: 10000 });
  await page.locator('[data-testid="booking-detail-tab-occupants"]').click();
  await page.waitForTimeout(400);

  // Open OccupantOcrPanel and switch to foreign guest
  await page.getByRole('button', { name: /Thêm khách lưu trú/i }).first().click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /Khách Nước Ngoài/i }).first().click();
  await page.waitForTimeout(200);
  const tinyJpegBase64 = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'passport.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(tinyJpegBase64, 'base64'),
  });
  await page.waitForTimeout(400);

  await page.getByRole('button', { name: /Quét AI OCR tự điền/i }).click();
  await page.waitForTimeout(700);

  assert(
    !calledGenerateModels.some((m) => m.includes('image')),
    `MUST NEVER call image model! Called: ${JSON.stringify(calledGenerateModels)}`
  );
  assert(
    calledGenerateModels[0] === 'gemini-2.5-flash',
    `Expected first OCR model to be gemini-2.5-flash, got ${JSON.stringify(calledGenerateModels)}`
  );
  const ocrText = await page.locator('[data-testid="detail-tab-occupants-panel"]').innerText();
  assert(ocrText.includes('gemini-2.5-flash'), 'Expected modelUsed gemini-2.5-flash shown');

  // Test C: Fallback 429 on gemini-2.5-flash -> succeeds on gemini-2.5-flash-lite
  mode = 'fallback_429';
  calledGenerateModels.length = 0;
  await page.getByRole('button', { name: /Thử quét lại|Quét AI OCR/i }).first().click();
  await page.waitForTimeout(700);
  assert(
    calledGenerateModels.includes('gemini-2.5-flash') && calledGenerateModels.includes('gemini-2.5-flash-lite'),
    `Expected fallback 2.5-flash -> 2.5-flash-lite, got ${JSON.stringify(calledGenerateModels)}`
  );

  // Test D: Zero Mock on all-429
  mode = 'all_429';
  calledGenerateModels.length = 0;
  await page.getByRole('button', { name: /Thử quét lại|Quét AI OCR/i }).first().click();
  await page.waitForTimeout(700);
  const errPanelText = await page.locator('[data-testid="detail-tab-occupants-panel"]').innerText();
  assert(
    errPanelText.includes('gemini-2.5-flash') && errPanelText.includes('gemini-2.5-flash-lite') && errPanelText.includes('gemini-2.0-flash'),
    `Expected all tried models listed in error, got: ${errPanelText}`
  );

  await ctx.close();
  assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
  assert(pageErrors.length === 0, `Page errors: ${pageErrors.join('; ')}`);
  console.log('GEMINI_OCR_VISION_MODEL_QA_PASSED');
} finally {
  await browser.close();
  viteProc.kill();
}
process.exit(0);
