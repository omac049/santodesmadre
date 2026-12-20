// Keep duplicate file IDs when the same panel is used on two placements.
export function panels(files) {
 if (!Array.isArray(files)) throw Error('Missing artwork')
 return files.filter(f=>f?.type!=='preview').map(f=>{
  if(!Number.isSafeInteger(f?.id)||f.id<1||f.status!=='ok'||!/^[-a-z0-9_]{1,64}$/i.test(f.type))throw Error('Unverified artwork')
  return [f.type,f.id]
 }).sort((a,b)=>a[0].localeCompare(b[0],'en')||a[1]-b[1])
}
export function threads(options) {
 return (options??[]).filter(o=>o.id==='embroidery_type'||o.id.startsWith('thread_colors')).map(({id,value})=>{
  if(!/^[a-z_0-9]{1,64}$/.test(id)||!(value==='flat'||Array.isArray(value)&&value.length<=10&&value.every(c=>/^#[a-f0-9]{6}$/i.test(c))))throw Error('Thread review required')
  return [id,Array.isArray(value)?value.map(c=>c.toUpperCase()).sort():value]
 }).sort((a,b)=>a[0].localeCompare(b[0],'en'))
}
export function matchesArtwork(v,item) {
 try {
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
  return item?.variant_id===v.variant&&item.sync_variant_id===v.sync&&v.panels.length>0&&same(panels(item.files),v.panels)&&same(threads(item.options),v.threads)
 }catch{return false}
}

export function matchesRuido(product, item) {
  if (!Array.isArray(item?.files)) return false;
  // Printful may include unused thread placeholders on printed blanks.
  if (!product.setup) return matchesArtwork(product, {...item, options: []});
  return matchesArtwork(product, item);
}
