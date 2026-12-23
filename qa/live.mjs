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
  const page=await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>check(false,name+' script '+e.name));
  page.on('response',r=>{if(local(r.url()) && r.status()>=400)check(false,name+' '+r.status()+' '+pathname(r.url()))});
  const go=async url=>{
    const r=await page.goto(url,{waitUntil:'domcontentloaded',timeout:30000});
    check(r.ok(),name+' page '+pathname(url));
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
    if(name==='desktop'){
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
    await pool(assets,5,async src=>{
      const good=await page.evaluate(async url=>{
        const i=new Image();i.src=url;
        try{await i.decode();return i.naturalWidth>0&&i.naturalHeight>0}catch{return false}
      },src);
      if(!good)bad.push(pathname(src));
    });
    note(name,'unique images checked',assets.size,'bad',bad.length);
    for(const src of bad)check(false,name+' decode '+src);
    // Further UI cases below.
  }catch(e){check(false,name+' test '+e.message.split('\n')[0].split('https:')[0].slice(0,130)+' '+e.stack.match(/live.mjs:\d+/)?.[0])}
  finally{await ctx.close()}
}
for(const [engine,options,name] of [[webkit,devices['iPhone 13'],'mobile'],[chromium,{viewport:{width:1440,height:900}},'desktop']]){
  const b=await engine.launch();
  try{await inspect(b,options,name)}finally{await b.close()}
}
note('failures',failures.size);
if(failures.size)process.exitCode=1;
