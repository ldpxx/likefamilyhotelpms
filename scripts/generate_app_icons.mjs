import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const rootDir = process.cwd();
const pwMod = await import(pathToFileURL(path.resolve(rootDir, 'node_modules/playwright-core/index.mjs')).href);
const { chromium } = pwMod;

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
});

const renderSvgToPng = async (svgMarkup, size, outPath, omitBg = false) => {
  const ctx = await browser.newContext({
    viewport: { width: size, height: size },
    deviceScaleFactor: 1,
  });
  const page = await ctx.newPage();
  await page.setContent(`
    <!doctype html>
    <html>
      <body style="margin:0;padding:0;background:transparent;width:${size}px;height:${size}px;overflow:hidden;">
        ${svgMarkup}
      </body>
    </html>
  `);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await page.screenshot({ path: outPath, omitBackground: omitBg });
  await ctx.close();
};

try {
  // 1. Rounded-square icon (matches public/icon.svg)
  const squareSvg = (size) => `
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64" fill="none">
      <rect width="64" height="64" rx="14" fill="#1B5E4B"/>
      <path d="M16 44V26L32 16L48 26V44H16Z" stroke="#F7F6F3" stroke-width="3" stroke-linejoin="round"/>
      <path d="M27 44V34H37V44" stroke="#F7F6F3" stroke-width="3" stroke-linejoin="round"/>
      <circle cx="32" cy="25" r="2.5" fill="#E6C79C"/>
    </svg>
  `;

  // 2. Circle icon for ic_launcher_round.png
  const roundSvg = (size) => `
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64" fill="none">
      <circle cx="32" cy="32" r="32" fill="#1B5E4B"/>
      <path d="M16 44V26L32 16L48 26V44H16Z" stroke="#F7F6F3" stroke-width="3" stroke-linejoin="round"/>
      <path d="M27 44V34H37V44" stroke="#F7F6F3" stroke-width="3" stroke-linejoin="round"/>
      <circle cx="32" cy="25" r="2.5" fill="#E6C79C"/>
    </svg>
  `;

  // 3. Adaptive icon foreground (108dp canvas, artwork inside center 66dp safe zone)
  const foregroundSvg = (size) => `
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 108 108" fill="none">
      <g transform="translate(22, 22)">
        <path d="M16 44V26L32 16L48 26V44H16Z" stroke="#F7F6F3" stroke-width="3.2" stroke-linejoin="round"/>
        <path d="M27 44V34H37V44" stroke="#F7F6F3" stroke-width="3.2" stroke-linejoin="round"/>
        <circle cx="32" cy="25" r="2.6" fill="#E6C79C"/>
      </g>
    </svg>
  `;

  // Full-bleed square for PWA / Apple Touch Icon
  const fullBleedSquareSvg = (size) => `
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64" fill="none">
      <rect width="64" height="64" fill="#1B5E4B"/>
      <path d="M16 44V26L32 16L48 26V44H16Z" stroke="#F7F6F3" stroke-width="3" stroke-linejoin="round"/>
      <path d="M27 44V34H37V44" stroke="#F7F6F3" stroke-width="3" stroke-linejoin="round"/>
      <circle cx="32" cy="25" r="2.5" fill="#E6C79C"/>
    </svg>
  `;

  const densities = [
    { dir: 'mipmap-mdpi', launcher: 48, fg: 108 },
    { dir: 'mipmap-hdpi', launcher: 72, fg: 162 },
    { dir: 'mipmap-xhdpi', launcher: 96, fg: 216 },
    { dir: 'mipmap-xxhdpi', launcher: 144, fg: 324 },
    { dir: 'mipmap-xxxhdpi', launcher: 192, fg: 432 },
  ];

  const resBase = path.resolve(rootDir, 'android/app/src/main/res');
  for (const d of densities) {
    await renderSvgToPng(squareSvg(d.launcher), d.launcher, path.join(resBase, d.dir, 'ic_launcher.png'), true);
    await renderSvgToPng(roundSvg(d.launcher), d.launcher, path.join(resBase, d.dir, 'ic_launcher_round.png'), true);
    await renderSvgToPng(foregroundSvg(d.fg), d.fg, path.join(resBase, d.dir, 'ic_launcher_foreground.png'), true);
  }

  // Update adaptive background color to #1B5E4B
  fs.writeFileSync(
    path.join(resBase, 'values/ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#1B5E4B</color>\n</resources>\n`
  );

  // Also generate PWA / Web PNG icons matching public/icon.svg
  await renderSvgToPng(fullBleedSquareSvg(192), 192, path.resolve(rootDir, 'public/pwa-192x192.png'), false);
  await renderSvgToPng(fullBleedSquareSvg(512), 512, path.resolve(rootDir, 'public/pwa-512x512.png'), false);
  await renderSvgToPng(fullBleedSquareSvg(180), 180, path.resolve(rootDir, 'public/apple-touch-icon.png'), false);

  console.log('ALL_ICONS_GENERATED_SUCCESSFULLY');
} finally {
  await browser.close();
}
