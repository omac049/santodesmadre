// Run after the production build. Check what a crawler actually receives.
import sharp from 'sharp';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { minimum } from '../checkout-worker/src/offer-policy.mjs';
import { catalog } from '../checkout-worker/src/catalog.mjs';

const read = path => readFileSync('dist/' + path, 'utf8');
const ld = html => Array.from(html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g), m => JSON.parse(m[1]));
const home = read('index.html');
// Validate the final Pages artifact, after Astro removes unlisted mockups.
const photoPaths = new Set();
function collectPhotos(html) {
  for (const [path] of html.matchAll(/\/(?:ruido|tu-lugar|tanda)\/[\w.-]+\.webp\b/g)) {
    photoPaths.add(path);
  }
}
collectPhotos(home);
const index = ld(home).find(item => item['@type'] === 'CollectionPage').mainEntity.itemListElement;
const sitemap = read('sitemap-0.xml');
// Resolve the same cross-page policy references Google receives on each offer.
const store = ld(home).find(node => node['@type'] === 'Organization');
const returns = store.hasMerchantReturnPolicy;
const shipping = store.hasShippingService;
assert.equal(returns['@type'], 'MerchantReturnPolicy');
assert.equal(returns['@id'], 'https://santodesmother.com/#us-returns');
assert.equal(returns.applicableCountry, 'US');
assert.equal(returns.merchantReturnLink, 'https://santodesmother.com/returns/');
assert(!('merchantReturnDays' in returns) && !('returnPolicyCategory' in returns));
assert.equal(Boolean(shipping), home.includes('data-progress'));
if (shipping) {
  assert.equal(shipping['@type'], 'ShippingService');
  assert.equal(shipping['@id'], 'https://santodesmother.com/#us-standard-shipping');
  assert.equal(shipping.url, 'https://santodesmother.com/shipping/');
  const terms = shipping.shippingConditions;
  assert.equal(terms.shippingDestination.addressCountry, 'US');
  assert.deepEqual(terms.orderValue, { '@type': 'MonetaryAmount', minValue: minimum / 100, currency: 'USD' });
  assert.deepEqual(terms.shippingRate, { '@type': 'MonetaryAmount', value: 0, currency: 'USD' });
}
const urls = new Set();
const skus = new Set();
let groups = 0;

assert(!ld(home).some(node => ['Product','ProductGroup'].includes(node['@type'])));
assert(index.length > 0);
assert.equal(index.length, readdirSync('dist/products').length);
for (const item of index) {
  const { pathname } = new URL(item.url);
  assert.match(item.url, /^https:\/\/santodesmother\.com\/products\/[a-z0-9-]+\/$/);
  assert(!urls.has(item.url), item.url);
  urls.add(item.url);
  assert(home.includes('href="' + pathname + '"'), pathname);
  assert(sitemap.includes('<loc>' + item.url + '</loc>'), pathname);
  const html = read(pathname.slice(1) + 'index.html');
  collectPhotos(html);
  assert(html.includes('rel="canonical" href="' + item.url + '"'), pathname);
  assert(!html.includes('noindex') && !html.includes('AggregateOffer'));
  assert.equal((html.match(/<h1\b/g) || []).length, 1);
  const products = ld(html).filter(node => ['Product','ProductGroup'].includes(node['@type']));
  assert.equal(products.length, 1);
  const [entity] = products;
  assert.equal(entity.name, item.name);
  assert.equal(entity.url, item.url);
  if (entity.hasVariant) {
    groups++;
    assert(entity.productGroupID && entity.hasVariant.length > 1);
    assert.deepEqual(entity.variesBy, ['https://schema.org/size']);
  }
  const options = new Map(Array.from(html.matchAll(/<input [^>]*name="variant"[^>]*>/g), ([tag]) =>
    [tag.match(/value="([^"]+)"/)[1], Number(tag.match(/data-cents="(\d+)"/)[1])]));
  for (const v of entity.hasVariant ?? [entity]) {
    assert(!skus.has(v.sku), v.sku);
    skus.add(v.sku);
    assert.equal(v['@type'], 'Product');
    assert.equal(v.offers['@type'], 'Offer');
    assert.equal(v.offers.priceCurrency, 'USD');
    assert.deepEqual(v.offers.hasMerchantReturnPolicy, { '@id': returns['@id'] }, v.sku);
    assert.deepEqual(v.offers.shippingDetails, shipping ? {
      '@type': 'OfferShippingDetails', hasShippingService: { '@id': shipping['@id'] },
    } : undefined, v.sku);
    assert.equal(v.offers.price, (catalog[v.sku].cents / 100).toFixed(2), v.sku);
    assert.equal(options.get(v.sku), catalog[v.sku].cents);
    options.delete(v.sku);
    assert.equal(v.offers.url, entity.hasVariant ? item.url + '?variant=' + encodeURIComponent(v.sku) : item.url);
    assert.equal(v.url, v.offers.url);
    assert(v.image.startsWith('https://santodesmother.com/'));
    if (entity.hasVariant) assert(v.size);
  }
  assert.equal(options.size, 0);
}
console.log('Checked', urls.size, 'product pages,', groups, 'groups and', skus.size, 'offers.');

assert(photoPaths.size > 0, 'No product photos found in the shop');
for (const path of photoPaths) {
  const { format, width, height } = await sharp('dist' + path).metadata();
  assert(format === 'webp' && width && height, 'Invalid storefront image ' + path);
}
console.log('Checked', photoPaths.size, 'deployed product images including responsive sources.');
