import type { Playlist } from './playlists';
import { playlists } from './playlists';

export type GenreKey = 'hip-hop' | 'latin' | 'mexican' | 'rnb-soul' | 'lofi-focus';
export type LanguageKey = 'en' | 'es' | 'bilingual';

export interface PlaylistMeta {
  genreKey: GenreKey;
  genreLabel: string;
  language: LanguageKey;
  languageLabel: string;
  schemaLanguage: string | string[];
  coverImage?: string;
}

export const GENRE_META: Record<GenreKey, { label: string; shortLabel: string; description: string }> = {
  'hip-hop': {
    label: 'Hip-Hop & Rap',
    shortLabel: 'Hip-Hop',
    description: 'Boom bap, underground lyricism, cruising beats, and Latin bars.',
  },
  latin: {
    label: 'Latin & Fiesta',
    shortLabel: 'Latin & Fiesta',
    description: 'Salsa, merengue, cumbia sonidera, rock en español, old-school perreo, and late-night asada anthems.',
  },
  mexican: {
    label: 'Mexican Classics',
    shortLabel: 'Mexican Classics',
    description: 'Norteñas, corridos, rancheras, mariachi, and timeless heartache ballads.',
  },
  'rnb-soul': {
    label: 'R&B, Soul & Funk',
    shortLabel: 'R&B & Soul',
    description: 'Late-night desert R&B, velvet basslines, dusty breaks, and crate-dug soul.',
  },
  'lofi-focus': {
    label: 'Lofi, Chill & Focus',
    shortLabel: 'Chill & Focus',
    description: 'Lofi beats, instrumental chillhop, and sunset grooves for studying, deep work, and slowing down.',
  },
};

const LANGUAGE_LABELS: Record<LanguageKey, { label: string; schema: string | string[] }> = {
  en: { label: 'English', schema: 'en' },
  es: { label: 'Español', schema: 'es' },
  bilingual: { label: 'Bilingual', schema: ['en', 'es'] },
};

const COVER_SLUGS = new Set([
  'barras-bass',
  'asada-after-hours',
  'midnight-in-the-602',
  'crate-digger-s-gold',
  'guitarras-y-recuerdos',
]);

const PLAYLIST_CLASSIFICATION: Record<string, { genreKey: GenreKey; language: LanguageKey }> = {
  'rap-espanol-sin-filtro': { genreKey: 'hip-hop', language: 'es' },
  'low-rpm-cruising-hip-hop': { genreKey: 'hip-hop', language: 'en' },
  'below-the-radar-underground': { genreKey: 'hip-hop', language: 'bilingual' },
  'barras-bass': { genreKey: 'hip-hop', language: 'bilingual' },
  'golden-era-no-skips': { genreKey: 'hip-hop', language: 'en' },
  'asada-after-hours': { genreKey: 'latin', language: 'es' },
  'crate-digger-s-gold': { genreKey: 'rnb-soul', language: 'en' },
  'guitarras-y-recuerdos': { genreKey: 'latin', language: 'es' },
  'midnight-in-the-602': { genreKey: 'rnb-soul', language: 'en' },
  'sabor-a-barrio': { genreKey: 'latin', language: 'es' },
  'el-tio-del-norte': { genreKey: 'mexican', language: 'es' },
  'dolidas-pero-sabrosas': { genreKey: 'mexican', language: 'es' },
  'la-tia-puso-el-ambiente': { genreKey: 'latin', language: 'es' },
  'puro-viejo-sabroso': { genreKey: 'mexican', language: 'es' },
  'perreo-de-la-vieja-escuela': { genreKey: 'latin', language: 'es' },
  'pen-game-elite-hip-hop': { genreKey: 'hip-hop', language: 'en' },
  'soul-on-wax-boom-bap': { genreKey: 'hip-hop', language: 'en' },
  'concrete-cocaine': { genreKey: 'hip-hop', language: 'en' },
  'salsa-brava-y-sabrosa': { genreKey: 'latin', language: 'es' },
  'merengue-de-marquesina': { genreKey: 'latin', language: 'es' },
  'lofi-study-hall': { genreKey: 'lofi-focus', language: 'en' },
  'desert-focus-no-lyrics': { genreKey: 'lofi-focus', language: 'en' },
  'la-vieja-escuela-nunca-muere': { genreKey: 'mexican', language: 'es' },
  'corridos-de-ayer-y-siempre': { genreKey: 'mexican', language: 'es' },
  'boom-bap-after-dark': { genreKey: 'hip-hop', language: 'en' },
  'barras-en-espanol': { genreKey: 'hip-hop', language: 'es' },
  'puro-cumbion-de-la-tia': { genreKey: 'latin', language: 'es' },
  'bachata-bendita': { genreKey: 'latin', language: 'es' },
  'tejano-de-oro': { genreKey: 'mexican', language: 'es' },
  'freestyle-pa-los-viejitos': { genreKey: 'rnb-soul', language: 'en' },
  'lowrider-oldies': { genreKey: 'rnb-soul', language: 'en' },
  'corridos-tumbados': { genreKey: 'mexican', language: 'es' },
  'sudor-y-sabor': { genreKey: 'hip-hop', language: 'bilingual' },
  'atardecer-en-el-desierto': { genreKey: 'lofi-focus', language: 'bilingual' },
  'road-trip-pal-rancho': { genreKey: 'latin', language: 'bilingual' },
  'boleros-de-medianoche': { genreKey: 'mexican', language: 'es' },
  'banda-pa-la-pista': { genreKey: 'mexican', language: 'es' },
};

export function getPlaylistMeta(slug: string): PlaylistMeta {
  const entry = PLAYLIST_CLASSIFICATION[slug] ?? { genreKey: 'hip-hop' as const, language: 'bilingual' as const };
  const lang = LANGUAGE_LABELS[entry.language];
  return {
    genreKey: entry.genreKey,
    genreLabel: GENRE_META[entry.genreKey].label,
    language: entry.language,
    languageLabel: lang.label,
    schemaLanguage: lang.schema,
    coverImage: COVER_SLUGS.has(slug) ? `/brand/covers/${slug}.webp` : undefined,
  };
}

export const GENRE_FILTERS = (Object.keys(GENRE_META) as GenreKey[]).map((key) => ({
  key,
  ...GENRE_META[key],
  count: playlists.filter((p) => getPlaylistMeta(p.slug).genreKey === key).length,
})).filter((genre) => genre.count > 0);

export function getRelatedPlaylists(current: Playlist, limit = 3): Playlist[] {
  const currentMeta = getPlaylistMeta(current.slug);
  const sameGenre = playlists.filter(
    (item) => item.slug !== current.slug && getPlaylistMeta(item.slug).genreKey === currentMeta.genreKey,
  );
  if (sameGenre.length >= limit) {
    return sameGenre.slice(0, limit);
  }
  const rest = playlists.filter(
    (item) => item.slug !== current.slug && getPlaylistMeta(item.slug).genreKey !== currentMeta.genreKey,
  );
  return [...sameGenre, ...rest].slice(0, limit);
}
