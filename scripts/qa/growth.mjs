import assert from 'node:assert/strict';
import guides from '../../src/data/guides.json' with {type:'json'};
const root='https://santodesmother.com';
export async function growth(page,base,other,products){
 page.setDefaultTimeout(11000);
 const get=async path=>{
   const r=await fetch(base+path);
   assert.equal(r.status,200,path);
   return r.text();
 };
 assert((await get('/sitemap-index.xml')).includes(root+'/sitemap-images.xml</loc>'));
 const xml=await get('/sitemap-images.xml');
 assert(xml.includes('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"'));
 const entries=Array.from(xml.matchAll(/<url><loc>(.*?)<\/loc>(.*?)<\/url>/g));
 assert.deepEqual(entries.map(m=>new URL(m[1]).pathname).sort(),[...products].sort());
 let images=0;
 for(const [,url,nodes] of entries){
   const files=Array.from(nodes.matchAll(/<image:loc>(.*?)<\/image:loc>/g),m=>m[1]);
   assert(files.length&&new Set(files).size===files.length&&files.every(f=>f.startsWith(root+'/')),url);
   images+=files.length;
 }
 const fit=async()=>{
   const problem=await page.evaluate(async()=>{
     await document.fonts.ready;
     await new Promise(r=>requestAnimationFrame(r));
     const width=document.documentElement.scrollWidth;
     if(width<=innerWidth+2)return null;
     const out=Array.from(document.querySelectorAll('body *')).filter(x=>x.getBoundingClientRect().right+scrollX>innerWidth+2&&x.offsetWidth).filter(x=>{
       for(let p=x.parentElement;p&&p!==document.body;p=p.parentElement)if(getComputedStyle(p).overflowX!=='visible')return false;
       return true;
     }).map(x=>[x.tagName,x.id,String(x.className).slice(0,40),x.offsetWidth,Math.round(x.getBoundingClientRect().right+scrollX)]);
     const wide=Array.from(document.querySelectorAll('main,main>*,.mast,.footer,#sides>*,#shop>*')).filter(x=>x.scrollWidth>x.clientWidth+1).map(x=>[x.id,x.className,x.scrollWidth,x.clientWidth]);
     return [innerWidth,width,scrollX,out.slice(0,18),wide.slice(0,15)];
   });
   if(problem)console.error('Page geometry',JSON.stringify(problem));
   assert(!problem,page.url()+' overflow '+JSON.stringify(problem));
 };
 const visit=async path=>{
   assert.equal((await page.goto(path)).status(),200,path);
   await fit();
 };
 // Verify every primary Pin asset, including the entire first publishing rotation.
 await visit('/quiz/');
 const sources=products.map(path=>'/pins/'+path.split('/')[2]+'-1.jpg');
 // Keep peak bitmap memory low on mobile. Report transport errors separately from bad JPEGs.
 const bad=[];
 for(let i=0;i<sources.length;i+=10){
   const batch=await page.context().newPage();
   try{
     await batch.goto('/quiz/');
     const errors=await batch.evaluate(async sources=>{
       const failures=[];
       for(const src of sources){
         try{
           const response=await fetch(src);
           if(!response.ok)throw Error('HTTP '+response.status);
           const blob=await response.blob();
           if(blob.type!=='image/jpeg'||blob.size<8000)throw Error(blob.type+' '+blob.size);
           const bitmap=await createImageBitmap(blob);
           try{if(bitmap.width!==1000||bitmap.height!==1500)throw Error('dimensions')}
           finally{bitmap.close()}
         }catch(e){failures.push(src+' '+String(e))}
       }
       return failures;
     },sources.slice(i,i+10));
     bad.push(...errors);
   }finally{await batch.close()}
 }
 if(bad.length)console.error('Pin checks failed',bad);

 console.log(sources.length-bad.length,'primary Pinterest assets decoded');
 await visit('/admin/marketing/');
 const pins=Array.from({length:3},(_,i)=>({id:'olvida-tee-'+(i+1),slug:'olvida-tee',campaign:'demo',title:'Sample',board:'Test',state:'Approved',publishDate:'2026-12-30',slot:i+1,en:'Test',es:'Prueba'}));
 const demo={pins,stories:[],metrics:{},index:[]};
 await page.locator('#file').setInputFiles({name:'demo.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(demo))});
 await page.locator('article').first().waitFor();
 assert(await page.locator('#csv').isDisabled());
 await page.click('#calendar');
 assert.equal(await page.locator('#agenda a').count(),3);
 assert.equal(await page.inputValue('#start'),'2026-12-30');
 await fit();
 assert.equal(guides.length,12);
 for(const es of [false,true]){
   const hub=es?'/es/guias/':'/guides/';
   for(const slug of ['',...guides.map(g=>g.slug+'/'),'quiz']){
     const quiz=slug==='quiz';
     const path=quiz?(es?'/es/quiz/':'/quiz/'):hub+slug;
     assert(other.includes(path),path);
     await visit(path);
     assert.equal(await page.locator('h1').count(),1);
     assert.equal(await page.locator('html').getAttribute('lang'),es?'es':'en');
     assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'),root+path);
     const target=new URL(await page.getAttribute('main .switch','href'),base);
     assert.equal(target.origin,base);
     const alt=target.pathname;
     assert.equal(alt,quiz?(es?'/quiz/':'/es/quiz/'):(es?'/guides/':'/es/guias/')+slug);
     assert.equal(await page.getAttribute('link[hreflang="'+(es?'en':'es')+'"]','href'),root+alt);
     for(const href of await page.locator('main a').evaluateAll(list=>list.map(a=>a.pathname)))
       assert(href==='/'||other.includes(href)||products.includes(href),href);
     await page.locator('main img').evaluateAll(async list=>{
       for(const i of list){
         i.loading='eager';
         await new Promise(resolve=>requestAnimationFrame(resolve));
         await i.decode().catch(()=>{throw Error('Broken product image '+i.src+' on '+location.pathname)});
         if(!i.naturalWidth||!i.alt||i.alt.includes('Printful'))throw Error('Image or description missing '+i.src);
       }
     });
     if(!quiz){
       assert.equal(await page.locator(slug?'.rack a':'.sleeves a').count(),slug?4:12);
       await fit();
     }
   }
   console.log(hub,'guides and language links verified');
   const vote=i=>page.click('[data-round]:visible [data-vote="'+i+'"]');
   await vote(2);await page.click('[data-round]:visible [data-back]');
   for(const [i,name] of ['parranda','rotativo','cabina','vinilo'].entries()){
     await vote(i);await vote(i);await vote((i+1)%4);
     assert(page.url().endsWith('#'+name));
     assert.equal(await page.locator('[data-match]:visible .rack a').count(),2);
     await fit();
     if(i===0){
       await page.reload();
       await page.locator('[data-match]:visible').waitFor();
       await page.click('[data-copy]');
       await page.waitForFunction(()=>document.querySelector('[data-share] p').textContent.length>0);
       assert((await page.getAttribute('.switch','href')).endsWith('#'+name));
     }
     await page.click('[data-reset]');
   }
   await vote(1);await vote(2);await vote(3);
   assert(page.url().endsWith('#cabina'));
 }
 console.log('Quiz replay, sharing and results verified');
 await page.click('[data-match]:visible a[href*="build-a-bundle"]');
 const box=page.locator('#build-a-bundle');
 const design=box.locator('select[data-design]'),size=box.locator('select[data-fit]');
 const buy=box.locator('[type=submit]');
 await buy.waitFor();
 assert.equal(await design.first().inputValue(),'str-87');
 assert(await box.locator('form').evaluate(f=>!f.checkValidity()));
 await design.last().selectOption('str-70');
 await size.first().selectOption({index:1});
 await size.last().selectOption({index:2});
 const ids=await size.evaluateAll(xs=>xs.map(x=>x.value));
 const expected=Number((await box.locator('output').innerText()).replace('$',''));
 assert(expected>=65);
 await fit();
 const outside=await box.locator('summary, a, strong, img, button, label, select, p').evaluateAll(xs=>xs.flatMap(x=>{
   if(!x.getClientRects().length)return [];
   const r=x.getBoundingClientRect(),panel=x.closest('details').getBoundingClientRect();
   if(r.left<panel.left-1||r.right>panel.right+1)return [[x.tagName,r.left,r.right,panel.left,panel.right]];
   if(x.matches('strong,button,p')&&x.scrollWidth>x.clientWidth+2)return [[x.tagName,x.scrollWidth,x.clientWidth]];
   return [];
 }));
 assert.deepEqual(outside,[]);
 assert(await box.locator('select').evaluateAll(xs=>xs.every(x=>x.offsetWidth>=110&&x.getBoundingClientRect().right<=innerWidth)));
 await buy.click();
 await page.locator('[data-bag][open]').waitFor();
 const bag=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('sd-bag')).lines);
 assert.deepEqual((await bag()).map(p=>p.id),ids);
 assert.equal(Number((await page.innerText('[data-bag-subtotal]')).replace('$','')),expected);
 assert.match(await page.innerText('[data-progress]'),/reached free US shipping/);
 console.log('Two-tee subtotal, selection and free shipping verified');
 await page.click('[data-checkout]');
 await page.locator('[data-email]').waitFor();
 // Exercise the checkout payload without contacting the Worker, Stripe or Printful.
 const subtotal=Math.round(expected*100),discount=Math.round(subtotal/10);
 let payload;
 await page.route(/\/(shipping|checkout)$/,async route=>{
   const req=route.request();
   const headers={'access-control-allow-origin':base,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Content-Type'};
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
   if(req.url().endsWith('/shipping'))return route.fulfill({headers,json:{currency:'usd',subtotal_cents:subtotal,
     discount_cents:discount,shipping_cents:0,due_cents:subtotal-discount,ruleset:'sd65-v1'}});
   payload=req.postDataJSON();
   await route.fulfill({headers,status:200,json:{error:'qa_stop'}});
 });
 for(const [key,value] of Object.entries({email:'test@example.com',name:'QA Tester',street:'123 Test Street',city:'Phoenix',zip:'85003'}))
   await page.fill('[data-bag] input[data-'+key+']',value);
 await page.selectOption('[data-bag] [data-state]','AZ');
 await page.click('[data-bag] .promo summary');
 await page.fill('[data-coupon]','PRIMERA10');
 await Promise.all([page.waitForResponse(r=>r.url().endsWith('/checkout')&&r.request().method()==='POST'),page.click('[data-checkout]')]);
 await page.locator('[data-checkout]:enabled').waitFor();
 assert(await page.locator('[data-shop-status]').isVisible());
 assert.deepEqual(payload.items,ids.map(id=>({id,quantity:1})));
 assert.equal(payload.expected_shipping,0);
 assert.equal(payload.expected_discount,discount);
 assert.equal(payload.expected_cents,subtotal-discount);
 assert.equal(payload.coupon,'PRIMERA10');
 await page.click('[data-bag] [data-close]');
 // A capped second item must also prevent a partial add of the first.
 await page.evaluate(id=>localStorage.setItem('sd-bag',JSON.stringify({saved:Date.now(),lines:[{id,quantity:5}]})),ids[1]);
 await buy.click();
 assert.deepEqual(await bag(),[{id:ids[1],quantity:5}]);
 assert.match(await box.locator('[role=alert]').innerText(),/Limit/);
 await page.evaluate(()=>localStorage.clear());
 assert.deepEqual(bad,[]);
 console.log('Growth passed:',images,'image references,',sources.length,'Pin images, calendar, 24 guides, both hubs, quiz outcomes and two-tee bag through simulated checkout and coupon');
}
