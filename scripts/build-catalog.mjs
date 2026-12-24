// Derive every published URL and price from the HTML actually sent to shoppers.
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { catalog } from '../checkout-worker/src/catalog.mjs';
import { minimum } from '../checkout-worker/src/offer-policy.mjs';
import { isSticker, STICKER_FLAT_SHIPPING_CENTS } from '../checkout-worker/src/shipping.mjs';
// Public bag estimates are per single item. Checkout always obtains a fresh, destination-specific quote.
import estimates from './us-shipping.json' with {type:'json'};
const root='https://santodesmother.com';
const read=path=>readFileSync('dist/'+path,'utf8');
const ld=html=>Array.from(html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g),m=>JSON.parse(m[1]));
const home=read('index.html');
if(!home.includes('data-mode="live"'))process.exit(0);
const promo=home.includes('data-offers="sd65-v1"');
const listing=ld(home).find(n=>n['@type']==='CollectionPage').mainEntity.itemListElement;
const colors=['','Ivory','Black','White','Black','Ivory','White','Black','Ivory','Black','White','Forest green','Chile red','Cobalt blue','Forest green','Blue','Red','Medium blue','Black','Sand','White','Black','Black','White','White/Black','Black'];
Object.assign(colors,{31:'Natural',32:'Black',33:'Black',34:'Cream',35:'Orange',36:'Navy',37:'White',38:'Black'});
const age={35:'kids',36:'kids',37:'toddler',38:'toddler'};
const plain=x=>String(x).replace(/[\r\n\t]+/g,' ').replaceAll('"','″').trim();
const generated=x=>'trained_algorithmic_media:"'+plain(x)+'"';
const headers='id structured_title structured_description link canonical_link image_link availability price condition brand item_group_id size color gender age_group product_type shipping_label shipping included_destination'.split(' ');
const lines=[headers.join('\t')];
const today=new Date().toISOString().slice(0,10);
const previous=existsSync('.previous-catalog.json')?JSON.parse(readFileSync('.previous-catalog.json','utf8')):{};
const records={}, ids=new Set();
const digest=x=>createHash('sha256').update(x).digest('hex');
const seenImages=new Map();
function photo(url){
  const path='dist'+new URL(url).pathname;
  if(!seenImages.has(path))seenImages.set(path,digest(readFileSync(path)));
  return seenImages.get(path);
}
const imageEntries=[];
const escapeXml=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
for(const {url} of listing){
  const html=read(new URL(url).pathname.slice(1)+'index.html');
  const data=ld(html);
  const product=data.find(n=>['ProductGroup','Product'].includes(n['@type']));
  const trail=data.find(n=>n['@type']==='BreadcrumbList').itemListElement;
  const key=html.match(/data-product="([^"]+)"/)[1];
  const number=key.startsWith('str-')?Number(key.slice(4)):0;
  const variants=product.hasVariant??[product];
  // Include each large product or gallery image once per landing page.
  const images=new Set([...variants.map(v=>v.image),...Array.from(html.matchAll(/data-view="([^"]+)"/g),m=>new URL(m[1],root).href)]);
  for(const image of images){
    assert.equal(new URL(image).origin,root);
    assert(!image.includes('-540.webp')&&!image.includes('/pins/'),image);
    photo(image);
  }
  imageEntries.push('<url><loc>'+escapeXml(url)+'</loc>'+Array.from(images,image=>'<image:image><image:loc>'+escapeXml(image)+'</image:loc></image:image>').join('')+'</url>');
  const details=product.description.slice(product.name.length+3).split(' · ')[0];
  const apparel=number ? number<=25||number>=55||number in age : !/sticker|art print|tote/i.test(product.name);
  const color=number && number<55 ? colors[number] : details;
  const links=Array.from(html.matchAll(/href="(\/products\/[^"]+)"/g),m=>m[1]);
  const fingerprint=digest(JSON.stringify([product,trail,links,variants.map(v=>photo(v.image))]));
  const old=previous[url];
  const lastmod=old?.fingerprint===fingerprint && /^\d{4}-\d\d-\d\d$/.test(old.lastmod) && old.lastmod<=today ? old.lastmod : today;
  records[url]={fingerprint,lastmod};
  for(const v of variants){
    const o=v.offers,id=v.sku;
    assert(!ids.has(id)&&id.length<=50&&catalog[id].cents===Math.round(Number(o.price)*100),id);
    ids.add(id);
    const free=promo&&catalog[id].cents>=minimum;
    const sticker=isSticker(id);
    const rate=free ? 0 : sticker ? STICKER_FLAT_SHIPPING_CENTS : estimates.cents[catalog[id].variant];
    assert(Number.isSafeInteger(rate) && (free ? rate===0 : rate>0), 'Missing US shipping estimate for '+id);
    const shipping='US::Standard:'+(rate/100).toFixed(2)+' USD';
    const size=v.size||html.match(/class="one-option">\s*([^<]+)</)?.[1]||'One size';
    const title=v.name+(apparel?' · '+color:'');
    assert(plain(title).length<=150 && (!apparel || (color&&size)),id);
    const row=[id,generated(title),generated(product.description),o.url,url,v.image,
      o.availability.endsWith('/InStock')?'in_stock':'out_of_stock',o.price+' USD','new','Santo Desmadre',
      product.hasVariant?key:'',apparel||product.hasVariant?plain(size):'',apparel?color:'',
      apparel?'unisex':'',apparel?(age[number]||'adult'):'',plain(trail[1].name),
      free?'free-us':sticker?'sticker-us':'quoted-us',shipping,'Free_listings'];
    assert.equal(row.length,headers.length);
    lines.push(row.join('\t'));
  }
}
const map='sitemap-products.xml';
const xml=Object.entries(records).map(([url,{lastmod}])=>'<url><loc>'+url+'</loc><lastmod>'+lastmod+'</lastmod></url>').join('\n');
writeFileSync('dist/'+map,'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'+xml+'\n</urlset>');
writeFileSync('dist/sitemap-images.xml','<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n'+imageEntries.join('\n')+'\n</urlset>');
const idx=read('sitemap-index.xml');
assert(idx.includes('</sitemapindex>'));
writeFileSync('dist/sitemap-index.xml',idx.replace('</sitemapindex>','<sitemap><loc>'+root+'/'+map+'</loc></sitemap><sitemap><loc>'+root+'/sitemap-images.xml</loc></sitemap></sitemapindex>'));
writeFileSync('dist/catalog-dates.json',JSON.stringify(records));
writeFileSync('dist/merchant-products.tsv',lines.join('\n')+'\n');
console.log('Merchant catalog:',listing.length,'products,',ids.size,'offers');
