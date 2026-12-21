import collection from './sinTantoRuido.json';
import tanda from '../../checkout-worker/src/tanda.json';
import { merchLive, offersEnabled } from './shopStatus';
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

export const showRuido = studio || ((merchLive || offersEnabled) && (process.env.SD_RUIDO_RELEASE ?? 'enabled') === 'enabled');
export const expanded = studio || merchLive || offersEnabled;
const released: StoreCard[] = tanda.map(({ variants, ...card }) => ({
  ...card,
  variants: variants.map(({ id, label, cents }) => ({ id, label, cents })),
}));
const originalGroups: Record<string, string> = { tee: 'T-shirt', hoodie: 'Hoodie', sticker: 'Satin sticker' };
const previous: StoreCard[] = expanded
  ? [...released, ...merchProducts.map(p => ({ ...p, chapter: 'Sacred Heart', group: originalGroups[p.key] }))]
  : merchProducts;
// Proof holds are visible in the isolated studio only.
const cleared = collection.filter(p => !['26','27','28','29','30','50'].includes(p.number))
  .map(p => ({...p, variants:p.variants.filter(v=>v.available)}));
export const cards: StoreCard[] = studio ? collection : showRuido ? [...cleared, ...previous] : previous;
export const featured = showRuido ? cards.slice(0,3) : expanded
  ? released.filter(p => ['surco', 'lunes', 'abarrotes'].includes(p.key))
  : merchProducts;
