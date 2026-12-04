import sharp from 'sharp';

const source = 'public/brand/santo-desmadre-logo-commercial.png';
await sharp(source).resize({ width: 1200, withoutEnlargement: true }).webp({ quality: 86 }).toFile('public/brand/logo-commercial-web.webp');
await sharp(source).resize(1200, 630, { fit: 'contain', background: '#171714' }).flatten({ background: '#171714' }).jpeg({ quality: 85, mozjpeg: true }).toFile('public/brand/logo-commercial-social.jpg');
