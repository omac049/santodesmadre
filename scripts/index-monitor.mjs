// Node 22+, private use only. Never include inspection data in the public site.
import {readFileSync,writeFileSync,renameSync,existsSync,realpathSync} from 'node:fs';
import {basename,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
const site='https://santodesmother.com/';
const endpoint='https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
const valid=url=>/^https:\/\/santodesmother\.com\/products\/[a-z0-9-]+\/$/.test(url);
export function stateOf(result,url){
  const s=result?.inspectionResult?.indexStatusResult;
  if(!s?.verdict||s.verdict==='VERDICT_UNSPECIFIED')throw Error('No inspection verdict');
  const reason=s.coverageState||s.verdict;
  const status=s.googleCanonical&&s.googleCanonical!==url?'Alternate canonical':
    s.verdict==='PASS'?'Indexed':/unknown to google/i.test(reason)?'Unknown to Google':
    /currently not indexed/i.test(reason)?'Not indexed':s.verdict==='FAIL'?'Blocked or excluded':'Review';
  return {url,status,reason,canonical:s.googleCanonical||'',crawl:s.lastCrawlTime?.slice(0,10)||''};
}
export function readRows(html){
  return JSON.parse(html.match(/<script id="snapshot" type="application\/json">([^<]+)<\/script>/)[1]);
}
export function render(rows){
  assert(rows.length&&rows.every(r=>valid(r.url))&&new Set(rows.map(r=>r.url)).size===rows.length);
  const json=JSON.stringify(rows).replaceAll('<','\\u003c');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Santo Desmadre | Product indexing</title>
<style>
*{box-sizing:border-box}body{background:#f8f5ed;color:#1b211d;font:16px/1.5 system-ui;margin:0}main{max-width:1140px;margin:auto;padding:clamp(15px,4vw,50px)}
header{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;padding-bottom:14px;border-bottom:2px solid}header b{letter-spacing:.12em}header span,small{color:#4c554f}
h1{font:700 clamp(34px,6vw,64px)/1.04 Georgia;margin:30px 0 12px;letter-spacing:-.03em}a{color:#155a4b;text-underline-offset:4px}
#tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:24px 0}#tiles div{padding:18px;border-radius:6px;background:#ece7db}#tiles b{display:block;font-size:32px}#tiles div:first-child{background:#11493d;color:white}
input,select{padding:12px;font:inherit;min-width:0;border:1px solid #777b73;border-radius:4px;background:white;color:inherit}
form{display:flex;gap:10px}input{flex:1}.line{border-top:1px solid #c9c7bc;display:grid;grid-template-columns:2fr 1.3fr 1fr 1fr;gap:14px;padding:14px 0;overflow-wrap:anywhere}
small{display:block;font-size:13px}.ok{color:#116448}.pending{color:#874017}#count{margin:18px 0;font-size:14px}
@media(max-width:720px){#tiles,.line{grid-template-columns:repeat(2,minmax(0,1fr))}form{flex-direction:column}.line{font-size:14px}#tiles div{padding:12px}}
</style>
<main><header><b>SANTO DESMADRE</b><span>PRIVATE &nbsp; / &nbsp; GOOGLE SEARCH CONSOLE</span></header>
<h1>Product indexing</h1><div id="date"></div><section id="tiles"></section>
<form onsubmit="return false"><input aria-label="Find a product" placeholder="Find a product or exclusion reason" type="search" id="q"><select aria-label="Filter by status" id="filter"><option value="">All statuses</option></select></form>
<div id="count" aria-live="polite"></div><section id="results"></section><p><a href="https://search.google.com/search-console/index?resource_id=https%3A%2F%2Fsantodesmother.com%2F">Open Search Console ↗</a></p>
</main><script id="snapshot" type="application/json">${json}</script><script>
const get=id=>document.getElementById(id), rows=JSON.parse(get('snapshot').textContent),filter=get('filter'),q=get('q');
const add=(root,tag,text)=>{const e=document.createElement(tag);e.textContent=text;root.append(e);return e};
const n=status=>rows.filter(r=>r.status===status).length;
const pending=n('Pending inspection'),indexed=n('Indexed'),latest=rows.map(r=>r.checked||'').sort().at(-1);
get('date').textContent='Latest inspection '+(latest||'pending')+' · '+rows.length+' products. Counts reflect the last verified result for each URL.';
for(const [label,v] of [['Indexed',indexed],['Unknown to Google',n('Unknown to Google')],['Other findings',rows.length-indexed-pending-n('Unknown to Google')],['Pending',pending]]){
 const d=add(get('tiles'),'div',label);add(d,'b',v);
}
for(const s of [...new Set(rows.map(r=>r.status))].sort())add(filter,'option',s+' ('+n(s)+')').value=s;
function draw(){
 const list=get('results');list.replaceChildren();
 for(const r of rows){
 const slug=r.url.split('/')[4].replaceAll('-',' ');
 if(filter.value&&filter.value!==r.status||!(slug+' '+r.url+' '+r.reason).toLowerCase().includes(q.value.trim().toLowerCase()))continue;
 const d=add(list,'div','');d.className='line';
 const title=add(d,'div','');const a=add(title,'a',slug);a.href=r.url;a.target='_blank';a.rel='noopener noreferrer';
 if(r.canonical&&r.canonical!==r.url)add(title,'small','Google chose '+r.canonical);
 const s=add(d,'div',r.status);s.className=r.status==='Indexed'?'ok':'pending';
 if(r.reason&&r.reason!==r.status)add(s,'small',r.reason);
 for(const [label,v] of [['Inspected',r.checked],['Last crawl',r.crawl]]){const col=add(d,'div','');add(col,'small',label);add(col,'span',v||'—')}
 }
 get('count').textContent=list.childElementCount+' of '+rows.length+' products';
}
q.oninput=filter.onchange=draw;draw();
</script></html>`;
}
export async function inspect(url,token,request=fetch){
  assert(valid(url)&&token);
  const r=await request(endpoint,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({inspectionUrl:url,siteUrl:site,languageCode:'en-US'}),signal:AbortSignal.timeout(20000)});
  if(!r.ok)throw Error('Inspection failed with HTTP '+r.status);
  return {...stateOf(await r.json(),url),checked:new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Phoenix'}).format(new Date())};
}
async function main(){
 const token=process.env.GSC_ACCESS_TOKEN;
 if(!token)throw Error('Supply a read-only Google access token via GSC_ACCESS_TOKEN.');
 const target=resolve(process.argv[2]||'');
 const dir=realpathSync(dirname(target));
 assert(target.endsWith('.html')&&!dir.startsWith(resolve(dirname(fileURLToPath(import.meta.url)),'..')),'Use an HTML path outside this repository');
 const response=await fetch(site+'sitemap-products.xml',{redirect:'error',signal:AbortSignal.timeout(20000)});
 assert(response.ok);
 const urls=Array.from((await response.text()).matchAll(/<loc>([^<]+)<\/loc>/g),m=>m[1]);
 assert(urls.length&&urls.every(valid)&&new Set(urls).size===urls.length);
 const prior=new Map((existsSync(target)?readRows(readFileSync(target,'utf8')):[]).map(r=>[r.url,r]));
 const rows=urls.map(url=>prior.get(url)||{url,status:'Pending inspection'});
 let count=0;
 try{
  for(const [i,url] of urls.entries()){
    await delay(170);
    rows[i]=await inspect(url,token);
    count++;
  }
 }finally{
  if(count){
    const tmp=dir+'/.'+basename(target)+'.'+process.pid;
    writeFileSync(tmp,render(rows),{mode:0o600,flag:'wx'});
    renameSync(tmp,target);
  }
  console.log('Refreshed',count,'of',urls.length);
 }
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
