import { chromium, webkit, devices } from 'playwright';
const root = 'https://santodesmother.com';
const failures = new Set();
const note = (...args)=>console.log('QA', ...args);
const check = (pass,label)=>{if(!pass){failures.add(label);note('FAIL',label)}};
const local = s=>{try{return new URL(s,root).origin === root}catch{return false}};
const pathname = s=>new URL(s,root).pathname;
async function pool(items,concurrency,fn) {
  const queue = [...items];
  await Promise.all(Array.from({length:concurrency},async()=>{
    while(queue.length) await fn(queue.shift());
  }));
}
async function inspect(browser, options, name) {
  const ctx=await browser.newContext({...options,locale:'en-US',reducedMotion:'reduce'});
  const page=await ctx.newPage();page.on('requestfailed',r=>{if(local(r.url())&&r.resourceType()==='image')note(name,'image network',pathname(r.url()),r.failure()?.errorText)});
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>check(false,name+' script '+e.name));
  page.on('response',r=>{if(local(r.url()) && r.status()>=400)check(false,name+' '+r.status()+' '+pathname(r.url()))});
  const go=async url=>{
    const r=await page.goto(url,{waitUntil:'domcontentloaded',timeout:30000});
    if(r) check(r.ok(),name+' page '+pathname(url));
    await page.waitForLoadState('load');
  };
  const fit=async label=>{
    const dims=await page.evaluate(()=>[innerWidth,document.documentElement.scrollWidth,...[...document.querySelectorAll('dialog[open]')].map(d=>d.scrollWidth-d.clientWidth)]);
    check(dims[1]<=dims[0]+1 && dims.slice(2).every(n=>n<=2),name+' overflow '+label+' '+dims);
  };
  const verify=async loc=>loc.evaluateAll(async images=>Promise.all(images.map(async i=>{
    try{ i.loading='eager';await i.decode();return i.naturalWidth>0&&i.naturalHeight>0 }catch{return false}
  })));
  try {
    await go(root+'/');
    await fit('shop');
    const cards=page.locator('[data-product]');
    const count=await cards.count();
    const photos=page.locator('[data-product] .view img');
    const info=await page.evaluate(()=>({
      products:[...document.querySelectorAll('.piece-link')].map(a=>a.href),
      offers:document.querySelectorAll('input[name=variant]').length,
      links:[...document.links].map(a=>a.href),
      sets:[...document.querySelectorAll('[data-labels][data-start]')].map(e=>[+e.dataset.start,JSON.parse(e.dataset.labels).length]),
      refs:[...document.querySelectorAll('[data-photo],[data-view]')].flatMap(e=>[e.dataset.photo,e.dataset.view]).filter(Boolean),
      sources:[...document.images].flatMap(i=>[i.src,...i.srcset.split(',').map(s=>s.trim().split(' ')[0])]).filter(Boolean),
    }));
    note(name,'viewport',page.viewportSize().width,'products',count,'offers',info.offers);
    check(count===110&&info.products.length===110&&info.offers===578,name+' product counts');
    const visible=await verify(photos);
    check(visible.length===count&&visible.every(Boolean),name+' grid');
    note(name,'decoded thumbnails',visible.filter(Boolean).length);
    const assets=new Set([...info.refs,...info.sources].filter(local).map(s=>new URL(s,root).href));
    for(const [start,n] of info.sets)for(let j=start;j<start+n;j++)for(const suffix of ['.webp','-sm.webp'])assets.add(root+'/drop/'+j+suffix);
    const pages=new Set([...info.links].filter(local).map(pathname).filter(s=>s.endsWith('/')&&!s.startsWith('/admin')&&s!='/'));
    {
      await pool(pages,4,async path=>{
        try{
          const r=await ctx.request.get(root+path,{timeout:18000});
          check(r.ok()&&pathname(r.url())===path,'link '+path);
          const html=await r.text();
          if(info.products.includes(root+path))check(html.includes('data-product-form')&&html.includes('data-checkout'),'form '+path);
          for(const match of html.matchAll(/(?:src|srcset|data-view|data-photo|href|content)=["']([^"']+)["']/gi)){
            for(const v of match[1].split(',')){
              const url=v.trim().split(/\s/)[0];
              if(local(url)&&/\.(?:webp|png|jpe?g|svg|avif|gif)(?:\?|$)/i.test(url))assets.add(new URL(url,root+path).href);
            }
          }
          await r.dispose();
        }catch{check(false,'read '+path)}
      });
      note(name,'internal pages checked',pages.size);
    }
    const bad=[];
    const allSources=[...assets];
    // Limit the decoded image cache per document, especially on low-memory runners.
    for(let start=0;start<allSources.length;start+=18){
      const scan=await ctx.newPage();
      await pool(allSources.slice(start,start+18),2,async src=>{
        const result=await scan.evaluate(async url=>{
          const i=new Image();
          document.body.append(i);i.src=url;
          try{await i.decode();return i.naturalWidth&&i.naturalHeight?'ok':'dimensions'}
          catch(e){return e.name+' '+i.naturalWidth}
          finally{i.remove()}
        },src);
        if(result!=='ok'){note(name,'image issue',pathname(src),result);bad.push(pathname(src))}
      });
      await scan.close();
    }
    note(name,'unique images checked',assets.size,'bad',bad.length);
    for(const src of bad)check(false,name+' decode '+src);
    let optionsChecked=0, viewsChecked=0, productsChecked=0;
    const tabs=await Promise.all([ctx.newPage(),ctx.newPage()]);
    const queue=[...info.products];
    await Promise.all(tabs.map(async tab=>{
      while(queue.length){
        const url=queue.shift();
        const path=pathname(url);
        try{
          const response=await tab.goto(url,{waitUntil:'load',timeout:20000});
          if(!response?.ok())throw Error('loading product');
          const result=await tab.evaluate(async()=>{
            const product=document.querySelector('[data-product]');
            const photo=product.querySelector('.detail-photo img');
            const errors=[];
            const verifyPhoto=async expected=>{
              try{await photo.decode();if(!photo.naturalWidth||!photo.naturalHeight||expected&&new URL(expected,location.href).href!==photo.src)errors.push('source')}catch{errors.push('decode')}
            };
            await verifyPhoto();
            const buttons=[...product.querySelectorAll('[data-view]')];
            for(const btn of buttons){btn.click();await verifyPhoto(btn.dataset.view)}
            const variants=[...product.querySelectorAll('input[name="variant"]:not(:disabled)')];
            for(const input of variants){
              if(input.type==='radio')input.click();
              const cents=Math.round(Number(product.querySelector('[data-price]').textContent.replace(/[^0-9.]/g,''))*100);
              if(cents!==Number(input.dataset.cents))errors.push('price');
              if(input.type==='radio'&&(!input.checked||new URL(location.href).searchParams.get('variant')!==input.value))errors.push('selection');
              if(input.dataset.photo)await verifyPhoto(input.dataset.photo);
            }
            if(!variants.length||!product.querySelector('.add-button:enabled'))errors.push('add');
            if(document.documentElement.scrollWidth>innerWidth+1)errors.push('width');
            return {views:buttons.length,variants:variants.length,errors:[...new Set(errors)]};
          });
          optionsChecked+=result.variants;viewsChecked+=result.views;productsChecked++;
          check(!result.errors.length,name+' '+path+' '+result.errors.join(','));
        }catch(e){check(false,name+' render '+path+' '+e.name)}
      }
      await tab.close();
    }));
    note(name,'product pages rendered',productsChecked,'options selected',optionsChecked,'gallery buttons checked',viewsChecked);
    const loc=s=>page.locator(s);
    const tap=async q=>name==='mobile'?q.tap():q.click();
    const click=async s=>tap(loc(s));
    const test=async (caseName,fn)=>{
      try{await fn();note(name,caseName,'ran')}
      catch(e){if(local(page.url()))note(name,'step',e.message.split('\n').filter(l=>!l.includes('http')).join(' ').slice(0,310));check(false,name+' '+caseName+' '+e.name+' '+e.stack.match(/live.mjs:\d+/)?.[0]);}
    };
    const isAmount=async (selector,amount)=>Number((await loc(selector).innerText()).replace(/[^0-9.]/g,''))===amount;
    const total=n=>isAmount('[data-bag-subtotal]',n);
    const empty=async()=>{
      for(let i=0;i<6&&await loc('.bag-remove').count();i++)await tap(loc('.bag-remove').first());
      check(await total(0)&&await loc('[data-checkout]').isDisabled(),name+' empty');
      await click('[data-bag] [data-close]');
    };
    const results=()=>loc('[data-product]:visible').count();
    const fr=info.products.find(s=>s.includes('frontera-horizonte'));
    await test('filters and saved',async()=>{
      await loc('[data-chapter]').selectOption({label:'Barras & Recuerdos'});
      check(await results()===12,name+' chapter');
      await loc('[data-find]').fill('frontera');
      check(await results()===1,name+' search');
      await click('[data-product]:visible [data-save]');
      await click('[data-clear]');await click('[data-tab="5"]');
      check(await results()===1,name+' saved');
      await click('[data-product]:visible [data-save]');check(await results()===0,name+' unsave');
      await click('[data-clear]');await loc('[data-sort]').selectOption('1');
      const prices=await cards.evaluateAll(xs=>xs.map(x=>+x.dataset.low));
      check(prices.every((v,i)=>!i||v>=prices[i-1]),name+' sort');
      await click('[data-clear]');check(await results()===110,name+' reset');
    });
    await test('six bundles',async()=>{
      await go(root+'/');
      await click('[data-language=es]');check(await loc('[data-language=es]').getAttribute('aria-pressed')==='true',name+' language');await click('[data-language=en]');
      const open=loc('.duo-open');check(await open.count()===6,name+' bundles');
      for(let k=0;k<6;k++){
        await tap(open.nth(k));
        const form=loc('dialog[open] [data-duo]');
        await form.waitFor();await fit('duo'+k);
        for(const fieldset of await form.locator('fieldset').all())await tap(fieldset.locator('label').first());
        check((await verify(form.locator('img'))).every(Boolean),name+' duo images '+k);
        const price=await form.locator('input:checked').evaluateAll(els=>els.reduce((n,e)=>n+Number(e.dataset.price),0)/100);
        check(await isAmount('dialog[open] [data-total]',price),name+' pair total '+k);
        if(k===0){
          await tap(form.locator('[type=submit]'));
          await loc('[data-bag][open]').waitFor();
          check(await total(price)&&await loc('.bag-remove').count()===2,name+' add pair');
          await empty();
        }else await tap(form.locator('[data-close]'));
      }
    });
    await test('quick view size and zoom',async()=>{
      await go(root+'/#shop');
      const btn=loc('[data-product]').filter({has:loc('.piece-link[href*="frontera-horizonte"]')}).locator('.view');
      await tap(btn);
      const scope='dialog.quick[open] ';
      await fit('quick');
      for(const v of await loc(scope+'[data-view]').all()){
        await tap(v);check((await verify(loc(scope+'.detail-photo img')))[0],name+' gallery');
      }
      await click(scope+'.detail-photo');check(await loc(scope+'.detail-photo').getAttribute('aria-pressed')==='true',name+' zoom');
      await click(scope+'.detail-photo');await click(scope+'.add-button');
      check((await loc(scope+'[data-size-error]').innerText()).length>0,name+' missing size');
      await click(scope+'label:has(input[data-label="4XL"])');
      check(await isAmount(scope+'[data-price]',41),name+' 4XL');
      await loc(scope+'[name=quantity]').selectOption('2');
      await click(scope+'.add-button');await loc('[data-bag][open]').waitFor();
      check(await total(82)&&/free/i.test(await loc('[data-progress]').innerText()),name+' free threshold');
      await fit('bag');await page.reload({waitUntil:'load'});await click('.open-bag');
      check(await total(82),name+' bag restored');await empty();
    });
    await test('single product and delivery',async()=>{
      await go(fr);await fit('product');
      await click('label:has(input[data-label="XL"])');
      check(await isAmount('[data-price]',34),name+' XL price');
      await click('.add-button');await loc('[data-bag][open]').waitFor();
      check(await total(34),name+' single total');
      check((await verify(loc('[data-bag-items] img')))[0],name+' bag thumbnail');
      await click('[data-checkout]');await fit('delivery');
      const next=loc('[data-checkout]');
      await tap(next);
      check(await loc('[data-email]').evaluate(i=>!i.validity.valid),name+' missing email');
      await loc('[data-zip]').fill('123');
      check(await loc('[data-zip]').evaluate(i=>!i.validity.valid),name+' ZIP validation');
      await loc('[data-zip]').fill('85003');
      await loc('[data-state]').selectOption('AZ');
      await fit('delivery completed');
      check(await next.isVisible()&&await next.isEnabled(),name+' continue to payment');
      if(name==='mobile' && process.env.CHECK_HANDOFF==='yes'){
        // Synthetic contact and public city hall for a rate check only. No payment interaction.
        for(const [field,value] of Object.entries({email:'qa-ios-cart@example.com',name:'Store QA',street:'200 W Washington St',city:'Phoenix'}))await loc('[data-'+field+']').fill(value);
        await tap(next);
        try{
          await page.waitForURL(url=>url.origin==='https://checkout.stripe.com',{timeout:65000,waitUntil:'domcontentloaded'});
          note(name,'Stripe reached');
          await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.getBoundingClientRect().width>0&&/^Pay( |$)/i.test(b.innerText.trim())),null,{timeout:45000});
          const visible=await loc('body').innerText();
          note(name,'Frontera line or merchant visible',/Santo Desmadre|Frontera/i.test(visible),'card UI',/Card information|Card number|Payment method/i.test(visible));
          note(name,'Pay visible, no submission');
          await fit('Stripe');
          note(name,'Stripe amount labels',(await loc('body').innerText()).match(/\$[0-9.]+/g)?.slice(0,9));
          const back=page.getByRole('link',{name:'Back to Santo Desmadre'});
          if(await back.isVisible()){
            await back.click();
            await page.waitForURL(u=>u.origin===root,{timeout:20000});
            await loc('[data-shop-outcome]').waitFor({state:'visible'});
            note(name,'cancelled with bag',await loc('[data-header-count]').textContent());
          }
        }catch{
          const body=await loc('body').innerText().catch(()=>'');
          note(name,'payment screen',body.length,'has payment option',/card number|payment method|apple pay|Pay with/i.test(body),'has merchant',/Santo Desmadre|Frontera/i.test(body),'has error',/error|unavailable|failed|something went wrong/i.test(body),'challenge',/challenge|verify|captcha/i.test(body));
          check(false,name+' Stripe handoff');
          if(local(page.url()))note(name,'checkout status',(await loc('[data-shop-status]').innerText()).slice(0,140));
        }
      }else await empty();
    });
  }catch(e){check(false,name+' test '+e.message.split('\n')[0].split('https:')[0].slice(0,130)+' '+e.stack.match(/live.mjs:\d+/)?.[0])}
  finally{await ctx.close()}
}
for(const [engine,options,name] of [[webkit,devices['iPhone 13'],'mobile'],[chromium,{viewport:{width:1440,height:900}},'desktop']]){
  const b=await engine.launch();
  try{await inspect(b,options,name)}finally{await b.close()}
}
note('failures',failures.size);
if(failures.size)process.exitCode=1;
