// Display catalog for /merch/. Prices here are for display only: the checkout Worker
// (checkout-worker/src/catalog.mjs) owns the real prices and rejects anything else.
// Keep sizes, ids and cents in step with that file.
export interface MerchVariant { id: string; label: string; cents: number; available?: boolean; img?: string }
export interface MerchProduct {
  key: string;
  name: string;
  detail: string;
  image: string;
  imageAlt: string;
  variants: MerchVariant[];
  defaultVariant: string;
}

const sizes = (prefix: string, base: number, plus2: number, plus3: number): MerchVariant[] => [
  { id: `${prefix}-s`, label: 'S', cents: base },
  { id: `${prefix}-m`, label: 'M', cents: base },
  { id: `${prefix}-l`, label: 'L', cents: base },
  { id: `${prefix}-xl`, label: 'XL', cents: base },
  { id: `${prefix}-2xl`, label: '2XL', cents: plus2 },
  { id: `${prefix}-3xl`, label: '3XL', cents: plus3 },
];

export const merchProducts: MerchProduct[] = [
  {
    key: 'tee',
    name: 'Sacred Heart T-Shirt',
    detail: 'Black · Unisex · Printed to order',
    image: '/merch/tee.webp',
    imageAlt: 'Black Santo Desmadre Sacred Heart T-shirt',
    variants: sizes('tee', 2900, 3100, 3300),
    defaultVariant: 'tee-m',
  },
  {
    key: 'hoodie',
    name: 'Sacred Heart Hoodie',
    detail: 'Black · Unisex · Printed to order',
    image: '/merch/hoodie.webp',
    imageAlt: 'Black Santo Desmadre Sacred Heart hoodie',
    variants: sizes('hoodie', 5500, 5700, 5900),
    defaultVariant: 'hoodie-m',
  },
  {
    key: 'sticker',
    name: 'Die-Cut Sticker',
    detail: '3 inches · Satin finish',
    image: '/merch/sticker.webp',
    imageAlt: 'Santo Desmadre Sacred Heart die-cut sticker',
    variants: [{ id: 'sticker-3', label: '3"', cents: 700 }],
    defaultVariant: 'sticker-3',
  },
];

export const usd = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;
export const fromPrice = (p: MerchProduct) => Math.min(...p.variants.map((v) => v.cents));
