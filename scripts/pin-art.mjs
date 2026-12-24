// Public, shareable catalog cards. Only use artwork already listed on a live PDP.
import sharp from 'sharp';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,readFileSync,readdirSync,statSync} from 'node:fs';
if(!existsSync('dist/merchant-products.tsv'))process.exit(0);
const files=new Map();
for(const url of Object.keys(JSON.parse(readFileSync('dist/catalog-dates.json','utf8')))){
  const path=new URL(url).pathname;
  assert(/^\/products\/[a-z0-9-]+\/$/.test(path));
  const html=readFileSync('dist'+path+'index.html','utf8');
  const ld=Array.from(html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g),m=>JSON.parse(m[1]));
  const {name,image}=ld.find(x=>['ProductGroup','Product'].includes(x['@type']));
  const chapter=ld.find(x=>x['@type']==='BreadcrumbList').itemListElement[1].name;
  const key=html.match(/data-product="([^"]+)"/)[1];
  const links=[...new Set(Array.from(html.matchAll(/href="(\/products\/[^"]+\/)"/g),m=>m[1]))].filter(x=>x!==path);
  files.set(path,{name,chapter,photo:'dist'+new URL(image).pathname,angle:key==='str-24'?180:key==='str-54'?-90:0,links});
}
mkdirSync('dist/pins',{recursive:true});
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;');
const ink='#181916',paper='#fbf0d6',gold='#f6bd63',red='#992e21';
const canvas=(bg,body)=>Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1500"><rect width="100%" height="100%" fill="'+bg+'"/>'+body+'</svg>');
const line=(s,y,size,color,bold=true)=>'<text x="500" y="'+y+'" text-anchor="middle" font-family="DejaVu Sans" font-weight="'+(bold?700:400)+'" font-size="'+Math.min(size,Math.floor(1200/s.length))+'" fill="'+color+'">'+escape(s)+'</text>';
async function tile({photo,angle},size,left,top,zoom=false){
  const side=zoom?Math.round(size*1.32):size;
  const source=sharp(photo).rotate(angle).resize(side,side,{fit:"contain",background:"#fff"});
  if(zoom)source.extract({left:Math.round(size*.16),top:Math.round(size*.16),width:size,height:size});
  return {input:await source.flatten({background:'#ffffff'}).png().toBuffer(),left,top};
}
let count=0;
for(const [path,item] of files){
  const slug=path.split('/')[2];
  const pair=item.links.slice(-2).map(link=>files.get(link));
  assert(pair.length===2 && pair.every(Boolean),slug);
  const {name,chapter}=item;
  const album=line('SANTO  ✦  DESMADRE',106,74,ink)+line(chapter.toUpperCase(),183,35,red)+
    line(name,1295,74,ink)+line('SANTODESMOTHER.COM',1424,31,red);
  const detail=line('SANTO DESMADRE    /    DETALLE',105,39,gold)+line(name,230,82,paper)+
    line(chapter,1380,56,paper)+line('SANTODESMOTHER.COM',1450,28,gold);
  const look=line('SANTO DESMADRE   /   IN THE MIX',88,40,paper)+line(name,1380,68,paper)+
    line('SANTODESMOTHER.COM',1450,27,paper);
  const variants=[
    [paper,album,[await tile(item,920,40,242)]],
    [ink,detail,[await tile(item,1000,0,293,true)]],
    [red,look,[await tile(item,736,132,145),await tile(pair[0],396,94,897),await tile(pair[1],396,510,897)]]
  ];
  for(const [i,[bg,text,photos]] of variants.entries()){
    const info=await sharp(canvas(bg,text)).composite(photos).jpeg({quality:86}).toFile('dist/pins/'+slug+'-'+(i+1)+'.jpg');
    assert(info.width===1000 && info.height===1500 && info.size>8000,slug);
    count++;
  }
}
const bytes=readdirSync('dist',{recursive:true,withFileTypes:true}).filter(f=>f.isFile()).reduce((sum,f)=>sum+statSync(f.parentPath+'/'+f.name).size,0);
console.log(count,'Pinterest cards verified. Total site size',Math.ceil(bytes/1e6),'MB');
assert(bytes<1_000_000_000,'Pages output too large');
