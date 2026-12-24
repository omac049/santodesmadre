type Piece = { id:string; quantity:number; name:string; cents:number; size:string; image:string };
type Result = 'busy' | 'full' | 'limit' | 'added';

export function initDuos(add: (pieces:Piece[])=>Result) {
  initBuilder(add);
  const section = document.querySelector<HTMLElement>('#duos');
  if (!section) return;
  const language = section.querySelectorAll<HTMLButtonElement>('[data-language]');
  function translate(lang:string) {
    section!.lang = lang === 'es' ? 'es' : 'en';
    for (const b of language) b.setAttribute('aria-pressed',String(b.dataset.language === section!.lang));
  }
  for (const button of language) button.onclick = () => translate(button.dataset.language!);
  translate(navigator.language.toLowerCase().startsWith('es') ? 'es' : 'en');

  const rail = section.querySelector<HTMLElement>('.duo-grid')!;
  const cards = Array.from(rail.querySelectorAll<HTMLElement>('.duo'));
  const count = section.querySelector<HTMLElement>('.duo-count')!;
  const index = () => Math.round(rail.scrollLeft / (cards[1].offsetLeft-cards[0].offsetLeft));
  rail.onscroll = () => {
    const current = Math.max(1,Math.min(cards.length,index()+1));
    const label = String(current).padStart(2,'0')+' / '+String(cards.length).padStart(2,'0');
    if (count.textContent !== label) count.textContent = label;
  };
  for (const b of section.querySelectorAll<HTMLButtonElement>('[data-move]')) {
    b.onclick = () => {
      const next = (index()+Number(b.dataset.move)+cards.length)%cards.length;
      rail.scrollTo({left:cards[next].offsetLeft-cards[0].offsetLeft,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    };
  }
  const price = (cents:number) => '$'+(cents/100).toFixed(cents%100 ? 2 : 0);
  for (const card of cards) {
    const dialog = card.querySelector('dialog')!;
    const form = dialog.querySelector('form')!;
    const fields = Array.from(form.querySelectorAll('fieldset'));
    const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
    const error = form.querySelector<HTMLElement>('.duo-error')!;
    const msg = (en:string,es:string) => section.lang==='es'?es:en;
    const selected = (field:HTMLFieldSetElement) => field.querySelector<HTMLInputElement>('input:checked');
    const refresh = () => {
      error.textContent='';
      const ready = fields.every(selected);
      submit.disabled = !ready;
      form.querySelector<HTMLElement>('.duo-hint')!.hidden = ready;
      let total=0;
      for (const field of fields) {
        const v=selected(field);
        const cents=v ? Number(v.dataset.price) : Math.min(...Array.from(field.querySelectorAll('input'),i=>Number(i.dataset.price)));
        field.querySelector('[data-amount]')!.textContent=price(cents);
        if(v) field.querySelector('img')!.src=v.dataset.img!;
        total+=cents;
      }
      form.querySelector('[data-total]')!.textContent=price(total);
    };
    card.querySelector<HTMLButtonElement>('.duo-open')!.onclick = () => { refresh(); dialog.showModal(); };
    form.onchange=refresh;
    form.onsubmit = e => {
      e.preventDefault();
      if (!dialog.open || !fields.every(selected)) return;
      // Match both choices against the same enabled storefront inputs as individual purchases.
      const pieces:Piece[]=[];
      for(const field of fields) {
        const id=selected(field)!.value;
        const product=document.getElementById(field.dataset.key!);
        const variant=Array.from(product?.querySelectorAll<HTMLInputElement>('[data-product-form] input[name=variant]:enabled')??[]).find(v=>v.value===id);
        if(!variant || variant.dataset.cents!==selected(field)!.dataset.price) break;
        pieces.push({id,quantity:1,name:product!.querySelector('.product-name')!.textContent!.trim(),
          cents:Number(variant.dataset.cents),size:variant.dataset.label!,
          image:variant.dataset.photo || product!.querySelector<HTMLImageElement>('.product-media img')!.getAttribute('src')!});
      }
      if(pieces.length!==2) {
        error.textContent=msg('A piece has changed. Refresh and choose again.','Una pieza cambió. Actualiza la página y vuelve a elegir.');
        return;
      }
      const result=add(pieces);
      if(result==='added') {
        dialog.close();
        document.querySelector<HTMLDialogElement>('[data-bag]')!.showModal();
      } else {
        error.textContent=result==='busy'?msg('Wait for your bag to finish updating.','Espera a que se actualice tu bolsa.'):
          result==='full'?msg('Make room in your bag for both pieces.','Haz espacio en tu bolsa para las dos piezas.'):
          msg('Your bag already has five of one size.','Ya tienes cinco piezas de una misma talla.');
      }
    };
  }
}

function initBuilder(add:(pieces:Piece[])=>Result) {
  const box=document.querySelector<HTMLDetailsElement>('#build-a-bundle');
  if (!box) return;
  const form=box.querySelector('form')!;
  const error=form.querySelector('[role=alert]')!;
  const fields=Array.from(form.querySelectorAll<HTMLElement>('.choice'));
  const price=(cents:number)=>'$'+(cents/100).toFixed(2);
  const choices=fields.map(field=>{
    const design=field.querySelector<HTMLSelectElement>('[data-design]')!;
    const fit=field.querySelector<HTMLSelectElement>('[data-fit]')!;
    const inputs=()=>Array.from(document.getElementById(design.value)?.querySelectorAll<HTMLInputElement>('[data-product-form] input[name=variant]:enabled')??[]);
    function refresh(){
      const option=design.selectedOptions[0];
      field.querySelector('a')!.href=option.dataset.path!;
      field.querySelector('strong')!.textContent=option.text;
      const img=field.querySelector('img')!;
      img.src=option.dataset.src!;
      img.alt=option.dataset.description!;
      fit.replaceChildren(new Option('Choose / Elige',''));
      for (const input of inputs()) fit.add(new Option(input.dataset.label+' · '+price(Number(input.dataset.cents)),input.value));
    }
    design.onchange=refresh;
    refresh();
    return {design,fit,inputs,refresh};
  });
  const update=()=>{
    error.textContent='';
    let total=0;
    for(const {inputs,fit} of choices) {
      const options=inputs();
      const picked=options.find(i=>i.value===fit.value);
      total+=picked?Number(picked.dataset.cents):Math.min(...options.map(i=>Number(i.dataset.cents)));
    }
    form.querySelector('output')!.value=(choices.every(x=>x.fit.value)?'':'From / Desde ')+price(total);
  };
  const openPair=()=>{
    if(location.hash!=='#build-a-bundle')return;
    const key=new URLSearchParams(location.search).get('tee');
    const first=choices[0];
    if(key && Array.from(first.design.options).some(o=>o.value===key)) {
      if(choices[1].design.value===key) {
        choices[1].design.value=first.design.value;
        choices[1].refresh();
      }
      first.design.value=key;
      first.refresh();
    }
    box.open=true;
    box.scrollIntoView({block:'start'});
    update();
  };
  window.addEventListener('hashchange',openPair);
  openPair();
  form.onchange=update;
  update();
  form.onsubmit=e=>{
    e.preventDefault();
    const pair:Piece[]=[];
    for(const {design,fit,inputs} of choices){
      const v=inputs().find(i=>i.value===fit.value);
      if(!v){error.textContent='Choose both sizes · Elige las dos tallas';return}
      const product=document.getElementById(design.value)!;
      pair.push({id:v.value,name:product.querySelector('.product-name')!.textContent!.trim(),size:v.dataset.label!,quantity:1,
        image:v.dataset.photo||product.querySelector<HTMLImageElement>('.product-media img')!.getAttribute('src')!,cents:Number(v.dataset.cents)});
    }
    const result=add(pair);
    if(result==='added')document.querySelector<HTMLDialogElement>('[data-bag]')!.showModal();
    else error.textContent= result==='limit'?'Limit of five per size and design · Máximo cinco por talla y diseño':
      result==='full'?'Make room for both · Haz espacio para las dos':'Try again in a moment · Inténtalo en un momento';
  };
}
