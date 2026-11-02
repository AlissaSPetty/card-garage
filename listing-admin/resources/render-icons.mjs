#!/usr/bin/env node
/**
 * Renders the iOS app icon + launch image from the committed SVG sources.
 *
 *   npm run ios:icons          (from listing-admin/)
 *
 * Inputs : resources/icon.svg (1024 artboard), resources/splash.svg (2732).
 * Outputs: resources/icon-preview.png (180px, for eyeballing small-size
 *          legibility) and, when the iOS project exists, the asset-catalog
 *          files Xcode actually ships:
 *            ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png
 *            ios/App/App/Assets.xcassets/Splash.imageset/splash-2732x2732*.png
 *
 * App Store Connect rejects an icon with an alpha channel, so every PNG is
 * flattened onto an opaque background and written WITHOUT alpha (sRGB).
 *
 * Uses sharp from listing-pipeline/ (already a dependency there) rather than
 * adding a native image dep to the SPA's install — run `npm ci` in
 * listing-pipeline/ once first.
 */
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, "..");
const pipelineRequire = createRequire(resolve(appRoot, "../listing-pipeline/package.json"));

let sharp;
try {
  sharp = pipelineRequire("sharp");
} catch {
  console.error("sharp not found — run `npm ci` in listing-pipeline/ first.");
  process.exit(1);
}

const iconSvg = readFileSync(resolve(here, "icon.svg"));
const splashSvg = readFileSync(resolve(here, "splash.svg"));

/** Rasterise an SVG to an opaque sRGB PNG of the given square size. */
async function renderOpaque(svg, size, background, out) {
  mkdirSync(dirname(out), { recursive: true });
  // density scales the SVG's intrinsic size so the raster is drawn at (or
  // above) the target resolution rather than upscaled.
  const meta = await sharp(svg).metadata();
  const density = Math.max(72, Math.ceil((72 * size) / (meta.width ?? size)));
  await sharp(svg, { density })
    .resize(size, size)
    .flatten({ background })
    .removeAlpha()
    .toColourspace("srgb")
    .png({ compressionLevel: 9 })
    .toFile(out);
  const check = await sharp(out).metadata();
  if (check.hasAlpha || check.width !== size || check.height !== size) {
    throw new Error(`${out}: expected ${size}x${size} without alpha, got ${JSON.stringify(check)}`);
  }
  console.log(`wrote ${out.replace(appRoot + "/", "")} (${size}x${size}, ${check.channels}ch)`);
}

const BRAND_INK = "#5a3d9a";
const SPLASH_BG = "#191623";

await renderOpaque(iconSvg, 180, BRAND_INK, resolve(here, "icon-preview.png"));

const assets = resolve(appRoot, "ios/App/App/Assets.xcassets");
if (existsSync(assets)) {
  await renderOpaque(iconSvg, 1024, BRAND_INK, resolve(assets, "AppIcon.appiconset/AppIcon-512@2x.png"));
  for (const suffix of ["", "-1", "-2"]) {
    await renderOpaque(
      splashSvg,
      2732,
      SPLASH_BG,
      resolve(assets, `Splash.imageset/splash-2732x2732${suffix}.png`),
    );
  }
} else {
  console.log("ios/ not present yet — skipped asset-catalog outputs (run `npx cap add ios` first).");
}
