// This origin has no bindings, forms, controls, checkout address or access to the parent DOM.
const origin = 'https://santodesmother.com';
const bridge = `
const owner='https://santodesmother.com';
const destination='G-VY0PCEJE0N';
const container='GTM-P6M3LX33';
window.dataLayer=[];
function gtag(){window.dataLayer.push(arguments)}
let ready=false;
addEventListener('message',e=>{
  if(e.origin!==owner||e.source!==parent||parent===window)return;
  const {event,path,items}=e.data||{};
  if(event==='stop'){
    window['ga-disable-'+destination]=true;
    gtag('consent','update',{analytics_storage:'denied'});
    for(const k of ['_ga','_ga_'+destination.slice(2)])document.cookie=k+'=; Max-Age=0; Path=/; Secure; SameSite=None';
    return;
  }
  if(!['page_view','view_item','add_to_cart','begin_checkout','spotify_click'].includes(event)||
    typeof path!=='string'||!/^\\/[a-zA-Z0-9_\\/-]{0,150}$/.test(path)||!Array.isArray(items)||items.length>10)return;
  const lines=[];
  for(const it of items){
    if(!/^[a-z0-9-]{1,64}$/.test(it.id)||!Number.isInteger(it.cents)||!Number.isInteger(it.quantity)||it.quantity<1||it.quantity>5)return;
    lines.push({item_id:it.id,price:it.cents/100,quantity:it.quantity});
  }
  if(!ready){
    ready=true;
    gtag('consent','default',{analytics_storage:'granted',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
    gtag('set',{page_location:owner+path,page_referrer:'',page_title:'Santo Desmadre',send_page_view:false,
      allow_google_signals:false,allow_ad_personalization_signals:false,cookie_flags:'SameSite=None;Secure'});
    window.dataLayer.push({'gtm.start':Date.now(),event:'gtm.js'});
    const tag=document.createElement('script');tag.async=true;
    tag.src='https://www.googletagmanager.com/gtm.js?id='+container;
    document.head.append(tag);
  }
  const params={send_to:destination,page_location:owner+path,page_referrer:'',page_title:'Santo Desmadre'};
  if(lines.length)Object.assign(params,{currency:'USD',value:items.reduce((n,x)=>n+x.cents*x.quantity,0)/100,items:lines});
  gtag('event',event,params);
});
parent.postMessage('sd-ready',owner);`;
export default {
  fetch(req) {
    const url = new URL(req.url);
    const headers = {
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': `default-src 'none'; script-src 'self' https://www.googletagmanager.com; connect-src https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com; img-src https://*.google-analytics.com https://www.googletagmanager.com; frame-ancestors ${origin}; form-action 'none'; base-uri 'none'`,
    };
    if (
      req.method !== 'GET' ||
      url.search ||
      req.headers.get('Sec-GPC') === '1' ||
      req.headers.get('DNT') === '1'
    )
      return new Response(null, { status: 403, headers });
    if (url.pathname === '/bridge.js')
      return new Response(bridge, { headers: { ...headers, 'Content-Type': 'text/javascript' } });
    if (url.pathname === '/events/')
      return new Response(
        '<!doctype html><html lang="en"><head><title>Santo Desmadre</title><script defer src="/bridge.js"></script></head><body></body></html>',
        { headers: { ...headers, 'Content-Type': 'text/html' } },
      );
    return new Response(null, { status: 404, headers });
  },
};
