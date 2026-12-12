import tanda from '../../checkout-worker/src/tanda.json';
import { merchLive } from './shopStatus';
import { merchProducts, type MerchProduct } from './merch';

export interface StoreCard extends MerchProduct {
  chapter?: string;
  copy?: string;
  es?: string;
  group?: string;
  number?: string;
}

// Only the local preview runner sets this. Never combine private proofs with a paid shop.
export const studio = process.env.SD_STUDIO_BUILD === 'local';
if (studio && (import.meta.env.PUBLIC_MERCH_LIVE === 'true' || import.meta.env.PUBLIC_MERCH_TEST_PREVIEW === 'true')) {
  throw new Error('Private proofs require an isolated build.');
}

export const expanded = studio || merchLive;
const released: StoreCard[] = tanda.map(({ variants, ...card }) => ({
  ...card,
  variants: variants.map(({ id, label, cents }) => ({ id, label, cents })),
}));
const originalGroups: Record<string, string> = { tee: 'T-shirt', hoodie: 'Hoodie', sticker: 'Satin sticker' };
export const cards: StoreCard[] = expanded
  ? [...released, ...merchProducts.map(p => ({ ...p, chapter: 'Sacred Heart', group: originalGroups[p.key] }))]
  : merchProducts;
export const featured = expanded
  ? released.filter(p => ['surco', 'lunes', 'abarrotes'].includes(p.key))
  : merchProducts;
