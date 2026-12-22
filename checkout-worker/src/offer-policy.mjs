import { catalog } from './catalog.mjs';
import { isSticker } from './shipping.mjs';
export const RULE = 'sd65-v1';
export const CODE = 'PRIMERA10';
export const minimum = 6500;
export function totals(items, standard, coupon) {
  const subtotal = items.reduce((n, item) => n + catalog[item.id].cents * item.quantity, 0);
  const free = subtotal >= minimum;
  const shipping = free ? 0 : standard;
  const discount = coupon ? Math.round(subtotal / 10) : 0;
  return { subtotal, standard, discount, shipping, free, revenue: subtotal - discount + shipping };
}
export function couponAllowed(items) {
  return !items.some(({ id }) => isSticker(id) || id.startsWith('str-67-sd-tl-tu-lugar-'));
}

const DEFAULT_PROMO_BPS = 1500;
// Product families use the stable storefront key at the start of each Worker SKU.
// Some sizes have different Printful product IDs for the same design.
const protectedPairs = [
  ['str-17-', 'str-19-'], // Ghost denim + Sunset crewneck
  ['str-17-', 'str-21-'], // Ghost denim + Marigold long sleeve
  ['str-19-', 'str-54-'], // Sunset crewneck + Marigold throw
  ['str-17-', 'str-20-'], // Ghost denim + Ghost tank
  ['str-21-', 'str-54-'], // Marigold long sleeve + Marigold throw
  ['str-21-', 'str-24-'], // Marigold long sleeve + Ghost socks
];

// Protect the full quoted cart even if the buyer adds another item or changes size.
export function promotionFloorBps(items) {
  const contains = prefix => items.some(({ id }) => id.startsWith(prefix));
  return protectedPairs.some(([a, b]) => contains(a) && contains(b)) ? 2500 : DEFAULT_PROMO_BPS;
}

// All amounts are integer USD cents. Compare directly, never against a rounded display percentage.
export function clearsFloor(revenue, supplier, buyerTax, bps = DEFAULT_PROMO_BPS) {
  if (
    ![revenue, supplier, buyerTax, bps].every(Number.isSafeInteger) ||
    revenue <= 0 ||
    supplier <= 0 ||
    buyerTax < 0
  )
    return false;
  // Reserve for domestic card processing, Radar, Climate and Stripe Tax.
  // Use the tax-inclusive charge even where a fee might be waived.
  const gross = revenue + buyerTax;
  const processing = 30 + Math.round((gross * 29) / 1000);
  const radar = 5;
  const climate = Math.ceil(gross / 100);
  const stripeTax = Math.ceil(gross / 200);
  const fee = processing + radar + climate + stripeTax;
  return (revenue - supplier - fee) * 10000 >= revenue * bps;
}
