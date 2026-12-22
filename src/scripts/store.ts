import { initSides } from './sides.js';
const all = <T extends HTMLElement = HTMLElement>(q:string) => Array.from(document.querySelectorAll<T>(q));
const one = <T extends HTMLElement = HTMLElement>(q:string) => document.querySelector<T>(q)!;
const light = one<HTMLDialogElement>('.lightbox');
const reel = one('[data-reel]');
const slides = (node:HTMLElement) => JSON.parse(node.dataset.labels!) as string[];
function show(node:HTMLElement,n:number) {
  const labels=slides(node);
  const i=(n+labels.length)%labels.length;
  node.dataset.index=String(i);
  const url='/drop/'+(Number(node.dataset.start)+i);
  const photo=node.querySelector('img')!;
  photo.srcset=url+'-sm.webp 540w, '+url+'.webp 1080w';
  photo.src=url+'.webp';
  photo.alt=labels[i];
  node.querySelector('[data-position]')!.textContent=(node===light ? labels[i]+' · ' : '')+String(i+1).padStart(2,'0')+' / '+labels.length;
}
for (const node of [light,reel]) {
  if (!node) continue;
  const step=(delta:number)=>show(node,Number(node.dataset.index||0)+delta);
  node.querySelector('button[data-prev]')!.addEventListener('click',()=>step(-1));
  node.querySelector('button[data-next]')!.addEventListener('click',()=>step(1));
  node.addEventListener('keydown',e=>{
    if(e.key==='ArrowLeft'||e.key==='ArrowRight') {e.preventDefault();step(e.key==='ArrowRight'?1:-1)}
  });
  let x=0,y=0;
  node.addEventListener('touchstart',e=>{x=e.touches[0].clientX;y=e.touches[0].clientY},{passive:true});
  node.addEventListener('touchend',e=>{
    const dx=e.changedTouches[0].clientX-x;
    if(Math.abs(dx)>55 && Math.abs(dx)>Math.abs(e.changedTouches[0].clientY-y)) step(dx>0?-1:1);
  });
}
function expand(source:HTMLElement,index:number) {
  light.dataset.labels=source.dataset.labels;
  light.dataset.start=source.dataset.start;
  show(light,index);
  light.showModal();
}
const gallery=light?.cloneNode(false) as HTMLElement;
const street=one('[data-street-photos]');
if(street) street.onclick=()=>expand(street,0);
if(reel) one('.enlarge').onclick=()=>expand(reel,Number(reel.dataset.index||0));
all('[data-slide]').forEach(b=>b.onclick=()=>expand(gallery,Number(b.dataset.slide)));
for(const dialog of all<HTMLDialogElement>('dialog')) {
  const close = dialog.querySelector<HTMLButtonElement>('[data-close]');
  if (close) close.onclick=()=>dialog.close();
  dialog.addEventListener('click',e=>{
    const r=dialog.getBoundingClientRect();
    if(e.target===dialog && (e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)) dialog.close();
  });
}
const bag=one<HTMLDialogElement>('[data-bag]');
if(bag) {
  one('.open-bag').onclick=()=>bag.showModal();
  const count=one('[data-bag-count]');
  const update=()=>one('[data-header-count]').textContent=count.textContent!.split(' ')[0];
  new MutationObserver(update).observe(count,{childList:true});
  update();
  all('[data-product-form]').forEach(f=>f.addEventListener('submit',e=>{
    if(!e.defaultPrevented) return;
    f.closest('dialog')?.close();
    bag.showModal();
  }));
}
if (one('[data-filters]')) initCollection();

function initCollection() {
  const list=all('[data-product]');
  const search=one<HTMLInputElement>('[data-find]');
  const chapter=one<HTMLSelectElement>('[data-chapter]');
  const sort=one<HTMLSelectElement>('[data-sort]');
  const tabs=all('[data-tab]');
  const fold=(v:string)=>v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const tags=[/.*/,/t-shirt|tee/i,/sport|outerwear|layers|kids|hoodie|crewneck/i,/headwear|footwear|bags|pets|drinkware|hat|beanie|tote/i,/desk|home|art print|sticker/i];
  const saved=new Set<string>();
  try {
    const keys=JSON.parse(localStorage.getItem('sd-favorites')||'[]');
    if(Array.isArray(keys)) keys.filter(k=>list.some(c=>c.id===k)).forEach(k=>saved.add(k));
  } catch {}
  let tab=0;
  function filter() {
    tabs.forEach((b,i)=>b.setAttribute('aria-pressed',String(tab===i)));
    let n=0;
    const sorted=[...list].sort((a,b)=>Number(sort.value)*(Number(a.dataset.low)-Number(b.dataset.low)));
    for(const card of sorted) {
      const isSaved=saved.has(card.id);
      card.querySelector('[data-save]')!.setAttribute('aria-pressed',String(isSaved));
      const group=card.dataset.category||card.querySelector('.product-name')!.textContent!;
      const match=tab===5 ? isSaved : tags[tab].test(group);
      card.hidden=!match || !!(chapter.value && chapter.value!==card.dataset.collection) ||
        !fold(card.textContent!).includes(fold(search.value.trim()));
      if(!card.hidden)n++;
      card.parentElement!.appendChild(card);
    }
    one('[data-count]').textContent=n ? n+(n===1?' piece':' pieces') :
      tab===5&&!saved.size ? 'Tap a heart to save a piece here.' : 'No matches. Try resetting your filters.';
  }
  function reset(){tab=0;search.value=chapter.value='';sort.value='0';filter()}
  tabs.forEach((b,i)=>b.onclick=()=>{tab=i;filter()});
  one('[data-filters]').oninput=filter;
  one('[data-clear]').onclick=reset;
  function persistSaved(){
    let persisted=true;
    try {localStorage.setItem('sd-favorites',JSON.stringify([...saved]))} catch {persisted=false}
    filter();
    return persisted;
  }
  let refreshSaved=()=>{};
  for(const card of list) {
    card.querySelector<HTMLButtonElement>('.view')!.onclick=()=>card.querySelector('dialog')!.showModal();
    const save=card.querySelector<HTMLButtonElement>('[data-save]')!;
    save.onclick=()=>{
      if(saved.has(card.id)) saved.delete(card.id); else saved.add(card.id);
      persistSaved();
      refreshSaved();
      (card.hidden ? tabs[tab] : save).focus({preventScroll:true});
    };
  }
  filter();
  function deepLink(){
    const card=list.find(c=>'#'+c.id===location.hash);
    if(card){reset();card.scrollIntoView();card.querySelector('dialog')!.showModal()}
  }
  window.addEventListener('hashchange',deepLink);
  if(!new URLSearchParams(location.search).has('checkout')) deepLink();

  // Featured pieces and the full catalog use the same product dialogs, bag and favorites.
  const sides=one('#sides');
  if(sides) refreshSaved=initSides(sides,list,saved,persistSaved,reset);
}

// Magnify the original mockup at the point tapped. Keyboard activation uses the default artwork position.
for (const photo of all<HTMLButtonElement>('.detail-photo')) {
  const dialog = photo.closest<HTMLElement>('dialog, .piece-panel')!;
  const label = photo.querySelector('span')!;
  const zoomed = () => photo.getAttribute('aria-pressed') === 'true';
  const setZoom = (on: boolean) => {
    photo.setAttribute('aria-pressed', String(on));
    label.textContent = on ? 'Zoom out' : 'Zoom';
  };
  const focusAt = (event: MouseEvent) => {
    const rect = photo.getBoundingClientRect();
    photo.style.setProperty('--x', (event.clientX - rect.left) / rect.width * 100 + '%');
    photo.style.setProperty('--y', (event.clientY - rect.top) / rect.height * 100 + '%');
  };
  photo.addEventListener('click', event => {
    const rect = photo.getBoundingClientRect();
    const centerTap = Math.abs((event.clientY - rect.top) / rect.height - 0.5) < 0.06;
    if (event.detail && event.target !== label && !centerTap) focusAt(event);
    else {
      photo.style.removeProperty('--x');
      photo.style.removeProperty('--y');
    }
    setZoom(!zoomed());
  });
  photo.addEventListener('pointermove', event => {
    if (zoomed()) focusAt(event);
  });
  const views = Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-view]'));
  const selectView = (choice: HTMLButtonElement) => {
    const img = photo.querySelector('img')!;
    setZoom(false);
    const sizeImage = dialog.querySelector<HTMLInputElement>('input[name="variant"]:checked')?.dataset.photo;
    img.src = choice === views[0] && sizeImage ? sizeImage : choice.dataset.view!;
    img.alt = choice.dataset.alt!;
    for (const el of views) el.setAttribute('aria-pressed', String(choice === el));
  };
  for (const el of views) el.addEventListener('click', () => selectView(el));
  if (views.length) {
    dialog.addEventListener('close', () => selectView(views[0]));
    dialog.addEventListener('change', () => selectView(views[0]));
  }
  dialog.addEventListener('change', () => setZoom(false));
  dialog.addEventListener('close', () => setZoom(false));
}
