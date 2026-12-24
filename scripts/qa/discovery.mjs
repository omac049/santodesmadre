import { growth } from './growth.mjs';
import { press } from './press.mjs';
import { render } from '../index-monitor.mjs';
import { chromium, webkit, devices } from 'playwright';
import assert from 'node:assert/strict';
const base=process.argv[2]||'http://127.0.0.1:4173';
const live=base.startsWith('https:');
const urls=async file=>Array.from((await (await fetch(base+'/'+file)).text()).matchAll(/<loc>([^<]+)<\/loc>/g),m=>new URL(m[1]).pathname);
const products=await urls('sitemap-products.xml');
const other=await urls('sitemap-0.xml');
const paths=['/',...other.filter(u=>/^\/(collections\/[^/]+|playlists\/[^/]+|tu-lugar-sigue-aqui)\/$/.test(u)),...products];
assert(products.length>=110);
assert(other.filter(p=>p.startsWith('/collections/')).length>=6);
assert(other.filter(p=>p.startsWith('/playlists/')).length>=37);
const feed=(await (await fetch(base+'/merchant-products.tsv')).text()).trim().split('\n').slice(1).map(row=>row.split('\t'));
assert.equal(feed.length,new Set(feed.map(row=>row[0])).size);
assert.equal(products.length,new Set(feed.map(row=>row[4])).size);
assert(feed.every(r=>/^US::Standard:\d+\.\d{2} USD$/.test(r[17]) && r[18]==='Free_listings'));
console.log('Verified US shipping on',feed.length,'offers');
for(const [engine,options] of [[chromium,{viewport:{width:1440,height:900}}],[webkit,devices['iPhone 13']]]){
 const browser=await engine.launch();
 try{
 const ctx=await browser.newContext({...options,baseURL:base,locale:'en-US'});
 await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 const errors=[];
 const create=async()=>{
   const p=await ctx.newPage();
   p.on('pageerror',e=>errors.push(p.url()+' '+e.message));
   p.on('response',r=>{if(r.status()>=400&&r.url().startsWith(base))errors.push(r.url()+' '+r.status())});
   return p;
 };
 const testPage=await create();
 const demo=products.map((path,i)=>({url:'https://santodesmother.com'+path,status:i?'Pending inspection':'Indexed'}));
 await testPage.setContent(render(demo));
 assert.equal(await testPage.locator('.line').count(),products.length);
 assert(await testPage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await testPage.locator('#filter').selectOption('Indexed');
 assert.equal(await testPage.locator('.line').count(),1);
 await testPage.locator('#filter').selectOption('');
 await testPage.locator('#q').fill('olvida');
 assert.equal(await testPage.locator('.line').count(),1);
 await press(testPage,base,other,products);
 await testPage.close();
 const features=await create();
 await growth(features,base,other,products);
 await features.close();
 console.log(engine.name(),'private dashboard passed using simulated inspections');
 const routes=live?paths.filter(u=>!u.includes('/products/')&&!u.includes('/playlists/')||/olvida-tee|ghost-denim-jacket|puro-cumbion-de-la-tia|rotativo-tee|die-cut-sticker/.test(u)):paths;
 let cursor=0;
 await Promise.all(Array.from({length:live?2:4},async()=>{
  const p=await create();
  while(cursor<routes.length){
   const path=routes[cursor++];
   const resp=await p.goto(path,{waitUntil:'load'});
   assert.equal(resp.status(),200,path);
   const [width,total]=await p.evaluate(()=>[innerWidth,document.documentElement.scrollWidth]);
   assert(total<=width+2,path+' overflow '+total+'/'+width);
   if(path.startsWith('/products/')){
     assert(!(await p.getAttribute('.detail-photo img','alt')).includes('Printful'),path);
     assert(await p.locator('.piece-note').isVisible(),path);
     assert.equal(await p.locator('.rack a').count(),4,path);
     assert(await p.locator('.add-button').isVisible(),path);
   }else if(path.startsWith('/playlists/')){
     assert.equal(await p.locator('.mc-product[href^="/products/"]').count(),3,path);
   }else if(path.startsWith('/collections/')){
     assert(await p.locator('.rack a').first().isVisible(),path);
     assert(await p.locator('.cover img').evaluate(img=>img.naturalWidth>0),path);
   }
  }
  await p.close();
 }));
 const page=await create();
 page.setDefaultTimeout(9000);
 await page.goto('/');
 await page.locator('.collection-links a[href*="bendita"]').click();
 await page.locator('.rack a[href*="rotativo"]').click();
 await page.locator('.more-pieces .rack a').first().click();
 await page.locator('.crumbs a[href*="bendita"]').click();
 await page.locator('.sound').click();
 await page.locator('.mc-product').first().click();
 assert(page.url().includes('/products/'));
 const row=feed.filter(r=>r[4].includes('/olvida-tee/')).at(-1);
 await page.goto(row[3].replace('https://santodesmother.com',base));
 const chosen=page.locator('input[name="variant"]:checked');
 await chosen.waitFor({state:'attached'});
 assert.equal(await chosen.inputValue(),row[0]);
 assert.equal(Number((await page.locator('[data-price]').first().textContent()).replace('$','')),parseFloat(row[7]));
 await page.locator('.add-button').click();
 await page.locator('[data-checkout]').waitFor({state:'visible'});
 assert.deepEqual(errors.slice(0,5),[]);
 console.log(engine.name(),routes.length,'pages, links, selection, price and bag passed',base);
 }finally{await browser.close()}
}
