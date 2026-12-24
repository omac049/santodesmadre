// Run after the production build. Check what a crawler actually receives.
import estimates from './us-shipping.json' with {type:'json'};
import { isSticker, STICKER_FLAT_SHIPPING_CENTS } from '../checkout-worker/src/shipping.mjs';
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
const sitemap = read('sitemap-products.xml');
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

const pathOf = url=>new URL(url).pathname;
const productPaths = new Set([...urls].map(pathOf));
const general=read('sitemap-0.xml');
const maps=read('sitemap-index.xml');
assert(maps.includes('/sitemap-products.xml</loc>') && !general.includes('/products/'));
assert.equal((sitemap.match(/<lastmod>\d{4}-\d\d-\d\d<\/lastmod>/g)||[]).length,urls.size);
const landing = new Set(), notes=new Set();
const feed=read('merchant-products.tsv').trimEnd().split('\n');
const header=feed.shift().split('\t');
const rows=new Map(feed.map(line=>{
  const cells=line.split('\t');
  assert.equal(cells.length,header.length);
  const row=Object.fromEntries(header.map((h,i)=>[h,cells[i]]));
  return [row.id,row];
}));
assert.equal(rows.size,skus.size);
assert.equal(feed.length,skus.size);
for (const url of urls) {
  const page=read(pathOf(url).slice(1)+'index.html');
  const data=ld(page);
  const crumb=data.find(n=>n['@type']==='BreadcrumbList').itemListElement;
  assert.equal(crumb.length,3);
  const category=pathOf(crumb[1].item);
  assert(page.includes('href="'+category+'"'));
  landing.add(category);
  const note=page.match(/<p class="piece-note"[^>]*>([^<]+)</)?.[1];
  assert(note && note.length>=40 && !notes.has(note),url);
  notes.add(note);
  const links=Array.from(page.matchAll(/href="(\/products\/[^"]+\/)"[^>]*>/g),m=>m[1]);
  assert(links.every(p=>p!==pathOf(url)&&productPaths.has(p)),url);
  assert(new Set(links).size>=4,url);
  const entity=data.find(n=>['Product','ProductGroup'].includes(n['@type']));
  for(const v of entity.hasVariant??[entity]){
    const r=rows.get(v.sku);
    assert.equal(r.link,v.url);
    assert.equal(r.canonical_link,url);
    assert.equal(r.image_link,v.image);
    assert.equal(r.price,v.offers.price+' USD');
    assert.equal(r.availability,v.offers.availability.endsWith('/InStock')?'in_stock':'out_of_stock');
    assert.equal(r.included_destination,'Free_listings');
    assert.equal(r.item_group_id,entity.productGroupID||'');
    assert(r.structured_description.startsWith('trained_algorithmic_media:"'));
    const item=catalog[r.id];
    const free=shipping && item.cents>=minimum;
    const sticker=isSticker(r.id);
    const expected=free?0:sticker?STICKER_FLAT_SHIPPING_CENTS:estimates.cents[item.variant];
    assert.equal(r.shipping_label,free?'free-us':sticker?'sticker-us':'quoted-us');
    assert.match(r.shipping,/^US::Standard:\d+\.\d{2} USD$/);
    assert.equal(Math.round(parseFloat(r.shipping.split(':').at(-1))*100),expected);
    assert(free||expected>0);
  }
}
const linked=new Set();
for(const path of landing){
  assert(general.includes(path+'</loc>') && home.includes('href="'+path+'"'),path);
  const page=read(path.slice(1)+'index.html');
  const list=ld(page).find(n=>n['@type']==='CollectionPage').mainEntity.itemListElement;
  for(const item of list){
    assert(page.includes('href="'+pathOf(item.url)+'"') && !linked.has(item.url));
    linked.add(item.url);
  }
}
assert.deepEqual(linked,urls);
let mixes=0;
for(const [,slug] of general.matchAll(/<loc>https:\/\/santodesmother\.com\/playlists\/([^/<>]+)\/<\/loc>/g)){
  const html=read('playlists/'+slug+'/index.html');
  const paths=Array.from(html.matchAll(/href="(\/products\/[^"]+\/)"[^>]*class="mc-product"/g),m=>m[1]);
  assert(new Set(paths).size===3 && paths.every(path=>productPaths.has(path)),slug);
  mixes++;
}
assert(mixes>0);
console.log('Discovery verified:',mixes,'playlists,',landing.size,'collections,',notes.size,'unique notes,',rows.size,'feed rows');
