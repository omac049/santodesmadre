import assert from 'node:assert/strict';
import journal from '../../src/data/journal.json' with {type:'json'};
export async function press(page,base,other,products){
  page.setDefaultTimeout(12000);
  const visit=async path=>{
    assert.equal((await page.goto(path)).status(),200,path);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),path);
  };
  for(const slug of ['',...journal.map(j=>j.slug+'/')]){
    const paths={en:'/stories/'+slug,es:'/es/historias/'+slug};
    for(const [lang,path] of Object.entries(paths)){
      assert(other.includes(path),path);
      await visit(path);
      assert.equal(await page.locator('html').getAttribute('lang'),lang);
      assert.equal(await page.locator('h1').count(),1);
      assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'),'https://santodesmother.com'+path);
      for(const [code,route] of Object.entries({...paths,'x-default':paths.en})){
        assert.equal(await page.locator('link[hreflang="'+code+'"]').getAttribute('href'),'https://santodesmother.com'+route);
      }
      assert.equal(await page.locator('.toggle').getAttribute('href'),lang==='en'?paths.es:paths.en);
      assert.equal(await page.locator(slug?'.piece':'.issues a').count(),slug?2:journal.length);
      assert(await page.locator('main img').evaluateAll(imgs=>Promise.all(imgs.map(async i=>{i.loading='eager';await i.decode();return i.naturalWidth>0})).then(xs=>xs.every(Boolean))));
      for(const url of await page.locator('main a').evaluateAll(links=>links.map(a=>a.getAttribute('href')))){
        assert(other.includes(url)||products.includes(url),url);
      }
      if(slug)assert(await page.locator('script[type="application/ld+json"]').evaluateAll(s=>s.some(x=>JSON.parse(x.textContent)['@type']==='Article')));
    }
  }
  for(const slug of ['boricua-hasta-la-muerte-tee','rotativo-tee','olvida-tee']){
    await visit('/products/'+slug+'/');
    const button=new URL(await page.locator('a[href*="pinterest.com/pin/create"]').getAttribute('href'));
    assert.equal(new URL(button.searchParams.get('url')).pathname,'/products/'+slug+'/');
    assert.equal(button.searchParams.get('media'),'https://santodesmother.com/pins/'+slug+'-1.jpg');
    for(const n of [1,2,3])assert.deepEqual(await page.evaluate(async src=>{
      const img=new Image();img.src=src;await img.decode();return [img.naturalWidth,img.naturalHeight];
    },'/pins/'+slug+'-'+n+'.jpg'),[1000,1500]);
  }
  await visit('/admin/marketing/');
  assert(!other.includes('/admin/marketing/'));
  assert.equal(await page.locator('#workspace').textContent(),'null');
  const demo={pins:[{slug:'olvida-tee',id:'olvida-tee-1',campaign:'demo',state:'Draft',title:'Test tee',board:'Test',en:'Demo',es:'Prueba'}],
    stories:[{slug:'coqui',en:'Story',es:'Historia'}],metrics:{start:'2026-01-01'},index:[]};
  const upload=async (id,raw)=>page.locator(id).setInputFiles({name:'demo.html',mimeType:'text/html',buffer:Buffer.from(raw)});
  await upload('#file','<script id="workspace" type="application/json">'+JSON.stringify(demo)+'</script>');
  await page.locator('article img').first().waitFor();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  await page.selectOption('#lang','es');
  assert.equal(await page.locator('article textarea').first().inputValue(),'Prueba');
  assert(await page.locator('#csv').isDisabled());
  await page.getByRole('button',{name:'Approve',exact:true}).click();
  assert(await page.locator('#csv').isEnabled());
  const [file]=await Promise.all([page.waitForEvent('download'),page.click('#csv')]);
  assert.equal(file.suggestedFilename(),'Santo-Pins-es.csv');
  await page.click('#calendar');assert(await page.locator('#agenda a').first().isVisible());
  await page.click('#insights');await page.fill('#visits','20');await page.fill('#orders','1');
  assert.match(await page.innerText('#rate'),/5\.00/);
  await upload('#refresh','<script id="snapshot" type="application/json">[{"url":"https://santodesmother.com/products/olvida-tee/","status":"Indexed"}]</script>');
  await page.locator('#index summary').waitFor();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  console.log('Editorial, media and marketing controls passed',base);
}
