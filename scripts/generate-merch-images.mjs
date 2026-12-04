// Turns Printful mockup PNGs into square WebP product images for /merch/.
// Usage: node scripts/generate-merch-images.mjs <dir with tee.png, hoodie.png, sticker.png>
// Download the mockups from the Printful API store (sync variant files of type "preview").
import sharp from 'sharp';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const [srcDir] = process.argv.slice(2);
if (!srcDir) {
  console.error('Usage: node scripts/generate-merch-images.mjs <mockup dir>');
  process.exit(1);
}

const SIZE = 800;
const BACKGROUND = { r: 236, g: 230, b: 218, alpha: 1 }; // matches .product-media background
const outDir = new URL('../public/merch/', import.meta.url).pathname;
await mkdir(outDir, { recursive: true });

// Fraction of the square the trimmed product should fill.
const fill = { tee: 0.86, hoodie: 0.86, sticker: 0.62 };

for (const name of ['tee', 'hoodie', 'sticker']) {
  const input = join(srcDir, `${name}.png`);
  // Trim transparent or flat white margins so every product sits at a consistent size.
  const trimmed = await sharp(input).trim({ threshold: 10 }).toBuffer();
  const target = Math.round(SIZE * fill[name]);
  const product = await sharp(trimmed).resize(target, target, { fit: 'inside' }).toBuffer();
  await sharp({ create: { width: SIZE, height: SIZE, channels: 4, background: BACKGROUND } })
    .composite([{ input: product, gravity: 'center' }])
    .webp({ quality: 84 })
    .toFile(join(outDir, `${name}.webp`));
  console.log(`public/merch/${name}.webp`);
}
