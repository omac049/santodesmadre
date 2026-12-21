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
// All amounts are integer USD cents. Compare directly, never against a rounded display percentage.
export function clearsFloor(revenue, supplier, buyerTax, bps = 1500) {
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
