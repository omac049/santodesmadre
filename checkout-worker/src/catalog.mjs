// Product IDs verified against the private Printful API store.
export const APPROVED_ARTWORK_FILE_ID = 1131766359;

// The Stripe account default is digital services; these products are physical goods.
export const TAX_CODES = Object.freeze({
  apparel: 'txcd_30011000',
  physicalGoods: 'txcd_99999999',
});

export function getTaxCode(itemId) {
  return itemId.startsWith('sticker-') ? TAX_CODES.physicalGoods : TAX_CODES.apparel;
}

export const catalog = Object.freeze({
  'tee-s': { title: 'Sacred Heart T-Shirt — S', cents: 2900, variant: 4016, sync: 5687061272 },
  'tee-m': { title: 'Sacred Heart T-Shirt — M', cents: 2900, variant: 4017, sync: 5687061277 },
  'tee-l': { title: 'Sacred Heart T-Shirt — L', cents: 2900, variant: 4018, sync: 5687061281 },
  'tee-xl': { title: 'Sacred Heart T-Shirt — XL', cents: 2900, variant: 4019, sync: 5687061285 },
  'tee-2xl': { title: 'Sacred Heart T-Shirt — 2XL', cents: 3100, variant: 4020, sync: 5687061290 },
  'tee-3xl': { title: 'Sacred Heart T-Shirt — 3XL', cents: 3300, variant: 5295, sync: 5687061294 },
  'hoodie-s': { title: 'Sacred Heart Hoodie — S', cents: 5500, variant: 5530, sync: 5687061648 },
  'hoodie-m': { title: 'Sacred Heart Hoodie — M', cents: 5500, variant: 5531, sync: 5687061649 },
  'hoodie-l': { title: 'Sacred Heart Hoodie — L', cents: 5500, variant: 5532, sync: 5687061650 },
  'hoodie-xl': { title: 'Sacred Heart Hoodie — XL', cents: 5500, variant: 5533, sync: 5687061651 },
  'hoodie-2xl': { title: 'Sacred Heart Hoodie — 2XL', cents: 5700, variant: 5534, sync: 5687061652 },
  'hoodie-3xl': { title: 'Sacred Heart Hoodie — 3XL', cents: 5900, variant: 5535, sync: 5687061653 },
  'sticker-3': { title: 'Sacred Heart Die-Cut Sticker — 3 inches', cents: 700, variant: 24965, sync: 5687061655 },
});
