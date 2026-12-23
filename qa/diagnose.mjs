// Isolate the redirect to Stripe from the actual store. No payment data or submission.
// Only use a synthetic contact, no real customer data. No session URLs, identifiers,
// console messages, screenshots or payment form fields are logged.
import { webkit, chromium, devices } from 'playwright';
const origin='https://santodesmother.com';
const stripe='https://checkout.stripe.com';
const note=(...x)=>console.log('QA',...x);
const ios=await webkit.launch();
const page=await ios.newPage({...devices['iPhone 13'],locale:'en-US'});
const watch=(p,key)=>{
  p.on('response',r=>{
    const url=new URL(r.url());
    if(url.hostname.endsWith('stripe.com')&&(r.status()>=400||r.request().resourceType()==='document'))note(key,'response',url.hostname,r.request().resourceType(),r.status());
  });
  p.on('requestfailed',r=>{let u=new URL(r.url());if(u.hostname.endsWith('stripe.com'))note(key,'network',u.hostname,r.resourceType(),/TLS|SSL|certificate/i.test(r.failure()?.errorText||'')?'TLS failure':'failed')});
  p.on('pageerror',e=>note(key,'script',e.name));
};
const survey=async(p,key)=>{
  const pay=p.locator('button:visible').filter({hasText:/^\s*(Pay\b|Place order|Submit payment|Review order)/i}).first();
  try{await pay.waitFor({state:'visible',timeout:35000})}catch{}
  const msg=(await p.locator('body').innerText()).trim();
  const ready=await pay.isVisible()&&/Santo Desmadre|Frontera/i.test(msg)&&/card|payment method|apple pay/i.test(msg);
  if(!ready)note(key,'screen labels',msg.length,JSON.stringify(msg.match(/(?:continue|pay now|shipping|email|try again|reload|card number|phone|enter address|sign in|verify|error|network|unavailable|please wait|refresh|payment|cancel|disabled|success|checkout|amount due|expired|test mode|security|country|optional|delivery|contact|robot|browser|unable|blocked|declined|invalid|processing)/gi)?.slice(0,26)||[]));
  note(key,'Stripe host',new URL(p.url()).origin===stripe,'pay button visible',ready,'card UI',/Card information|Payment method|Card number/i.test(msg),'merchant',/Santo Desmadre|Frontera/i.test(msg));
  if(!ready&&msg.length<380&&!/Santo Desmadre|@|Frontera|payment method|card number/i.test(msg)){
    const generic=msg.split('\n').filter(line=>!/[0-9]|http|@|[a-z]{20,}|[_=]/i.test(line)).join(' ').replace(/[^a-zA-Z '’.,!:?-]/g,' ').slice(0,210);
    note(key,'short error',generic);
  }
  return {ready,restricted:/denied|robot|captcha|challenge|automated|blocked|verification required/i.test(msg)};
};
try{
  watch(page,'WebKit');
  await page.goto(origin+'/products/frontera-horizonte-tee/',{waitUntil:'load'});
  for(const selector of ['label:has(input[data-label="XL"])','.add-button','[data-checkout]'])await page.locator(selector).tap();
  for(const [key,v] of Object.entries({email:'qa-apple-webkit@example.com',name:'Store QA',street:'200 W Washington St',city:'Phoenix',zip:'85003'}))await page.locator('[data-'+key+']').fill(v);
  await page.locator('[data-state]').selectOption('AZ');
  await page.locator('[data-checkout]').tap();
  await page.waitForURL(url=>url.origin===stripe,{timeout:60000,waitUntil:'domcontentloaded'});
  const checkout=page.url();
  const mobile=await survey(page,'WebKit');
  if(!mobile.ready)process.exitCode=1;
  if(mobile.ready){
    const back=page.getByRole('link',{name:'Back to Santo Desmadre'});
    if(await back.isVisible())await back.click();
  }
  if(!mobile.ready&&!mobile.restricted){
    // Same unpaid QA session for the control. Never create a second session.
    const chrome=await chromium.launch();
    try{
      const control=await chrome.newPage({viewport:{width:390,height:844},locale:'en-US'});
      watch(control,'Chromium');
      await control.goto(checkout,{waitUntil:'domcontentloaded'});
      const result=await survey(control,'Chromium');
      if(!result.ready)process.exitCode=1;
      if(result.ready){
        const back=control.getByRole('link',{name:'Back to Santo Desmadre'});
        if(await back.isVisible())await back.click();
      }
    }finally{await chrome.close()}
  }
}catch(e){note('Stage failed',e.name,e.stack.match(/diagnose.mjs:\d+/)?.[0]);process.exitCode=1}
finally{await ios.close()}
