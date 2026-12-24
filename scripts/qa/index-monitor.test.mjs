import {readRows,render,inspect,stateOf} from '../index-monitor.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const url='https://santodesmother.com/products/example/';
const payload=(verdict,coverageState,googleCanonical)=>({inspectionResult:{indexStatusResult:{verdict,coverageState,googleCanonical}}});
test('separate unknown and alternate URLs from confirmed results',()=>{
 assert.equal(stateOf(payload('NEUTRAL','URL is unknown to Google'),url).status,'Unknown to Google');
 assert.equal(stateOf(payload('PASS','Indexed','https://santodesmother.com/'),url).status,'Alternate canonical');
 assert.throws(()=>stateOf({},url));
});
test('read-only inspection of canonical store pages, no credentials in results',async()=>{
 const row=await inspect(url,'stub',async (target,opts)=>{
   assert.equal(target,'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect');
   assert.equal(opts.redirect,'error');
   assert.deepEqual(JSON.parse(opts.body),{inspectionUrl:url,siteUrl:'https://santodesmother.com/',languageCode:'en-US'});
   return Response.json(payload('PASS','Indexed',url));
 });
 assert.equal(row.status,'Indexed');
 const html=render([row]);
 assert(!html.includes('stub'));
 assert.deepEqual(readRows(html),[row]);
 await assert.rejects(inspect(url,'stub',async()=>new Response('',{status:429})),/429/);
 await assert.rejects(inspect('https://example.org/','stub',async()=>{throw Error('should never request')}),{name:'AssertionError'});
 const tricky=[{url,status:'Review',reason:'</script><img>'}];
 assert.deepEqual(readRows(render(tricky)),tricky);
});
