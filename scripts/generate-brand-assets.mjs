import { mkdir } from 'node:fs/promises';
import sharp from 'sharp';

const source = 'public/brand/santo-desmadre-brand-identity-board.png';

await mkdir('public/brand/covers', { recursive: true });

await sharp(source).webp({ quality: 82 }).toFile('public/brand/identity-board.webp');
await sharp(source).extract({ left: 0, top: 0, width: 768, height: 510 }).webp({ quality: 84 }).toFile('public/brand/primary-logo.webp');
await sharp(source).extract({ left: 0, top: 0, width: 768, height: 510 }).resize(1200, 630, { fit: 'contain', background: '#171714' }).jpeg({ quality: 84, mozjpeg: true }).toFile('public/brand/social-preview.jpg');
await sharp(source).extract({ left: 780, top: 296, width: 225, height: 210 }).resize(192, 192, { fit: 'contain', background: '#0b0b0b' }).png().toFile('public/brand/icon.png');

const coverSlices = [
  { slug: 'barras-bass', left: 16, top: 776, width: 236, height: 236 },
  { slug: 'asada-after-hours', left: 532, top: 776, width: 236, height: 236 },
  { slug: 'midnight-in-the-602', left: 789, top: 776, width: 236, height: 236 },
  { slug: 'crate-digger-s-gold', left: 1042, top: 776, width: 236, height: 236 },
  { slug: 'guitarras-y-recuerdos', left: 1291, top: 776, width: 236, height: 236 },
];

for (const slice of coverSlices) {
  await sharp(source)
    .extract({ left: slice.left, top: slice.top, width: slice.width, height: slice.height })
    .webp({ quality: 86 })
    .toFile(`public/brand/covers/${slice.slug}.webp`);
}
