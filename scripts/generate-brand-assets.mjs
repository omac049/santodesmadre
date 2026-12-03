import sharp from 'sharp';

const source = 'public/brand/santo-desmadre-brand-identity-board.png';
await sharp(source).webp({ quality: 82 }).toFile('public/brand/identity-board.webp');
await sharp(source).extract({ left: 0, top: 0, width: 768, height: 510 }).webp({ quality: 84 }).toFile('public/brand/primary-logo.webp');
await sharp(source).extract({ left: 0, top: 0, width: 768, height: 510 }).resize(1200, 630, { fit: 'contain', background: '#171714' }).jpeg({ quality: 84, mozjpeg: true }).toFile('public/brand/social-preview.jpg');
