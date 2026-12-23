// Read only the listed products and options from the live storefront.
// Selection always returns to the existing product form for pricing and checkout.
export function initSides(root, cards, saved, persistSaved, resetShop) {
  const $ = (s) => root.querySelector(s),
    $$ = (s) => Array.from(root.querySelectorAll(s));
  const looks = JSON.parse(root.dataset.looks);
  const categories = {
    jerseys: [11, 12],
    bottoms: [13, 22, 23],
    jackets: [14, 15, 17],
    hoodies: [16, 18, 19],
    tops: [20, 21],
    extras: [24, 25, 31, 32, 33, 46, 47],
  };
  const catalog = cards.map((card) => {
    const name = card.querySelector('.product-name').textContent.trim();
    const group = card.dataset.category || '';
    const n = card.id.startsWith('str-') ? Number(card.id.slice(4)) : 0;
    let type = Object.keys(categories).find((k) => categories[k].includes(n)) || '';
    if (/^(tees|oversized tee|t-shirt)$/i.test(group)) type = 'tees';
    else if (/^(hoodie|crewneck)$/i.test(group)) type = 'hoodies';
    else if (/^(dad hat|tote|beanie)$/i.test(group)) type = 'extras';
    const tags = $('[data-heart="' + card.id + '"]')?.closest('.item').dataset.kind;
    const options = Array.from(card.querySelectorAll('input[name="variant"]:not(:disabled)'), (v) => [
      v.dataset.label,
      Number(v.dataset.cents),
    ]);
    return {
      card,
      key: card.id,
      name,
      type,
      design: tags?.split(' ').filter((tag) => ['vinyl', 'lucha', 'new', 'coqui', 'bendita-fiebre'].includes(tag)).join(' ') || '',
      options,
      photo: card.querySelector('.product-media img').getAttribute('src'),
      terms: [group, card.dataset.collection, card.querySelector('.product-detail').textContent].join(
        ' ',
      ),
      price: card.querySelector('.starting').textContent.trim(),
    };
  });
  const drawer = $('#drawer'),
    find = $('#find'),
    results = $('#results'),
    form = $('#fit'),
    remember = $('#remember');
  const byKey = new Map(catalog.map((p) => [p.key, p]));

  let at = 0,
    side = 'a',
    mode = '',
    fit = null,
    storage = true;
  const fitKey = 'sd-mix-v1';
  function read(key) {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch {
      storage = false;
      return null;
    }
  }
  function storeHere(key, value) {
    try {
      if (value) localStorage.setItem(key, JSON.stringify(value));
      else localStorage.removeItem(key);
    } catch {
      storage = false;
    }
  }
  function openProduct(p) {
    if (drawer.open) drawer.close();

    if (p.card.hidden) resetShop();
    if (fit?.size && p.type && p.type !== 'extras') {
      const option = Array.from(p.card.querySelectorAll('input[name="variant"]:not(:disabled)')).find(
        (el) => el.dataset.label === fit.size,
      );
      if (option && option.type === 'radio') {
        option.checked = true;
        option.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    p.card.querySelector('.view').click();
  }
  for (const el of $$('[data-piece]'))
    el.onclick = (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      openProduct(byKey.get(el.dataset.piece));
    };
  const goShop = () => {
    if (drawer.open) drawer.close();
    resetShop();
  };
  for (const a of $$('a[href="#shop"]')) a.addEventListener('click', goShop);
  function currentFit() {
    const e = form.elements;
    return { design: e.design.value, type: e.type.value, size: e.size.value, cap: e.cap.value };
  }
  function fillFit(f) {
    form.reset();
    if (f) for (const k of ['design', 'type', 'size', 'cap']) form.elements[k].value = f[k] || '';
    remember.checked = Boolean(f && f.remember && storage);
  }
  function match(f) {
    const picks = [];
    for (const p of catalog) {
      if (
        !p.type ||
        (f.design && !p.design.split(' ').includes(f.design)) ||
        (f.type && p.type !== f.type) ||
        (f.size && p.type === 'extras')
      )
        continue;
      const options = p.options.filter(([size]) => !f.size || size === f.size);
      if (!options.length) continue;
      const low = Math.min(...options.map((v) => v[1]));
      if (f.cap && low > Number(f.cap) * 100) continue;
      const rank = (saved.has(p.key) ? 100 : 0) + (p.design ? 10 : 0) + (p.type === 'tees' ? 2 : 0);
      picks.push({ ...p, rank, price: f.size ? f.size + ' · $' + low / 100 : p.price });
    }
    return picks.sort((a, b) => b.rank - a.rank);
  }
  const restored = read(fitKey);
  if (restored?.remember === true) {
    fillFit(restored);
    let f = currentFit();
    if (Object.keys(f).every((k) => restored[k] === f[k]) && match(f).length)
      fit = { ...f, remember: true };
  }
  function focusTurn(poster) {
    poster?.querySelector('.scene:not([hidden]) .turn')?.focus({ preventScroll: true });
  }
  function change(n, b = side) {
    at = (n + looks.length) % looks.length;
    side = b;
    $$('.scene').forEach((el) =>
      el.toggleAttribute('hidden', +el.dataset.look !== at || el.dataset.side !== side),
    );
    $$('.index').forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.do === 'pick' + at)));
    const l = looks[at];
    $('#announce').textContent =
      at +
      1 +
      ' of ' +
      looks.length +
      '. ' +
      (side === 'a' ? l.name + '. ' + l.alt : 'Side B. ' + l.sound);
  }
  function pair(picks) {
    for (const p of picks) {
      const i = looks.findIndex((l) => l.keys.includes(p.key));
      if (i >= 0) {
        change(i, 'a');
        return;
      }
    }
    change(0, 'a');
  }
  const heartIcon =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21C8 17 1 13 1 7A5.8 5.8 0 0 1 12 5A5.8 5.8 0 0 1 23 7C23 13 16 17 12 21Z"/></svg>';
  function paintHearts() {
    for (const b of $$('[data-heart]')) {
      const k = b.dataset.heart,
        on = saved.has(k);
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', (on ? 'Remove from saved pieces, ' : 'Save ') + byKey.get(k).name);
    }
    $('#favorites').textContent = (saved.size ? '♥' : '♡') + ' Saved (' + saved.size + ')';
    $('#top').classList.toggle('has-saved', saved.size > 0);
    $$('[data-do="saved"]').forEach((b) => b.setAttribute('aria-label', 'Saved pieces, ' + saved.size));
  }
  function saveChanges() {
    if (!persistSaved()) storage = false;
    paintHearts();
    if (!storage) $('#status').textContent = 'Changes last while this page stays open.';
  }
  function bindHeart(b) {
    b.innerHTML = heartIcon;
    b.onclick = () => {
      const k = b.dataset.heart,
        on = saved.has(k);
      if (on) saved.delete(k);
      else saved.add(k);
      if (drawer.open && mode === 'saved') openSaved();
      const msg = byKey.get(k).name + (on ? ' removed from saved pieces.' : ' saved.');
      $(drawer.open ? '#status' : '#announce').textContent = msg;
      saveChanges();
    };
  }
  $$('[data-heart]').forEach(bindHeart);
  function priceLine(p) {
    if (!fit || mode === 'mix' || !p.type) return p.price;
    const size = fit.size && p.type !== 'extras' ? fit.size : '';
    const options = p.options.filter((v) => !size || v[0] === size);
    if (!options.length) return p.price + ' · No ' + size + ' listed';
    const low = Math.min(...options.map((v) => v[1]));
    const line = size ? size + ' · $' + low / 100 : p.price;
    return fit.cap && low > +fit.cap * 100 ? line + ' · Over your budget' : line;
  }
  function row(p) {
    const wrap = document.createElement('div');
    wrap.className = 'choice';
    const a = document.createElement('a');
    a.className = 'result';
    a.href = '#' + p.key;
    a.dataset.key = p.key;
    a.setAttribute('aria-haspopup', 'dialog');
    a.onclick = (e) => {
      if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        openProduct(p);
      }
    };
    if (p.photo) {
      const img = new Image();
      img.alt = '';
      img.loading = 'lazy';
      img.src = p.photo;
      a.append(img);
    }
    const span = document.createElement('span'),
      b = document.createElement('b');
    b.textContent = p.name;
    span.append(b, document.createTextNode(priceLine(p)));
    a.append(span);
    a.insertAdjacentHTML('beforeend', '<svg class="i" aria-hidden="true"><use href="#up"/></svg>');
    const heart = document.createElement('button');
    heart.className = 'heart';
    heart.dataset.heart = p.key;
    bindHeart(heart);
    wrap.append(a, heart);
    return wrap;
  }
  function list(ps) {
    results.replaceChildren(...ps.map(row));
    results.scrollTop = 0;
    paintHearts();
  }
  function panel(key, title, note, ps = []) {
    mode = key;
    $('#paneltitle').textContent = title;
    $('#note').textContent = note;
    $('#status').textContent = '';
    find.hidden = key !== 'search';
    form.hidden = key !== 'fit';
    $('#soundtrack').hidden = true;
    $('#toolbar').hidden = key !== 'mix';
    $('#unsave').hidden = key !== 'saved' || !saved.size;
    $('#drawer > .primary').hidden = key === 'fit';
    list(ps);
    if (!drawer.open) drawer.showModal();
    drawer.scrollTop = 0;
    if (!find.hidden) find.focus();
    else $('#close').focus({ preventScroll: true });
  }
  function openLook(i) {
    const l = looks[i];
    panel(
      'look',
      l.name,
      'Pick a piece to see the print and choose your size in the shop.',
      l.keys.map((k) => byKey.get(k)),
    );
  }
  function openSaved() {
    const note = saved.size
      ? storage
        ? 'Saved on this device.'
        : 'Saved while this page stays open.'
      : 'Tap a heart to keep a piece here.';
    panel(
      'saved',
      'Saved pieces',
      note,
      [...saved].reverse().map((k) => byKey.get(k)),
    );
  }
  $('#unsave').onclick = () => {
    saved.clear();
    saveChanges();
    openSaved();
  };
  $('#favorites').onclick = openSaved;
  function updateCount() {
    const f = currentFit(),
      n = match(f).length;
    $('#show-matches').textContent = n
      ? 'Show ' + n + (n === 1 ? ' match' : ' matches') + ' →'
      : 'No matches yet';
    $('#show-matches').disabled = !n;
    let idea = '';
    if (!n) {
      for (const [k, label] of [
        ['size', 'clothing size'],
        ['cap', 'price limit'],
        ['design', 'graphic'],
        ['type', 'piece type'],
      ]) {
        const count = match({ ...f, [k]: '' }).length;
        if (f[k] && count) {
          idea = 'Clear the ' + label + ' to see ' + count + (count === 1 ? ' match.' : ' matches.');
          break;
        }
      }
      if (!idea) idea = 'Try all designs and a wider budget.';
    }
    $('#hint').textContent = idea;
  }
  function openFit() {
    fillFit(fit);
    remember.disabled = !storage;
    panel(
      'fit',
      'Find my fit',
      'Build your mix from adult streetwear and selected extras. Every choice is optional.',
    );
    if (!storage) $('#status').textContent = 'Preferences last while this page stays open.';
    updateCount();
  }
  function summary(f) {
    return (
      [
        ({new: 'New tees', vinyl: 'Vinyl', lucha: 'Lucha', coqui: 'Coquí', 'bendita-fiebre': 'Bendita Fiebre'})[f.design] || '',
        f.type
          ? {
              tees: 'Tees',
              jerseys: 'Jerseys',
              tops: 'Tops',
              bottoms: 'Bottoms',
              hoodies: 'Hoodies & crewnecks',
              jackets: 'Jackets',
              extras: 'Extras',
            }[f.type]
          : '',
        f.size,
        f.cap ? 'Up to $' + f.cap : '',
      ]
        .filter(Boolean)
        .join(' · ') || 'All styles'
    );
  }
  function refresh() {
    for (const b of $$('[data-do="fit"]')) {
      const name = fit ? 'Your Mix' : 'Find my fit';
      b.setAttribute('aria-label', name);
      b.querySelector('text').textContent = name;
    }
    $('#personal').textContent = fit ? 'See my mix ↗' : 'Find my fit ↗';
    $('#hook').textContent = fit ? summary(fit) : 'Which pieces fit your style?';
    if (fit) pair(match(fit));
    else change(0, 'a');
    paintHearts();
  }
  function openMix() {
    if (!fit) {
      openFit();
      return;
    }
    const ps = match(fit);
    panel(
      'mix',
      'Your Mix',
      summary(fit) +
        ' · ' +
        ps.length +
        (ps.length === 1 ? ' match' : ' matches') +
        '. Confirm size and price in the shop.',
      ps,
    );
    const pick = ps.find((p) => looks.some((l) => l.keys.includes(p.key)));
    if (pick) {
      const i = looks.findIndex((l) => l.keys.includes(pick.key));
      const link = $('#soundtrack');
      link.href = looks[i].link;
      link.hidden = false;
      $('#song').textContent = looks[i].sound;
      $('#art').src = $$('.play img')[i].src;
    }
    if (!storage || fit.remember === false)
      $('#status').textContent = 'Your fit lasts while this page stays open.';
  }
  form.onchange = updateCount;
  form.addEventListener('reset', () => {
    $('#hint').textContent = '';
  });
  form.onsubmit = (e) => {
    e.preventDefault();
    const f = currentFit();
    if (!match(f).length) return;
    fit = { ...f, remember: remember.checked };
    storeHere(fitKey, fit.remember ? fit : null);
    refresh();
    openMix();
  };
  function clearFit() {
    fit = null;
    storeHere(fitKey, null);
    refresh();
    openFit();
    $('#status').textContent = 'Fit reset. Your saved pieces are unchanged.';
  }
  $('#personal').onclick = openMix;
  $('#edit').onclick = openFit;
  $('#reset-fit').onclick = $('#clear').onclick = clearFit;
  $('#close').onclick = () => drawer.close();

  const simple = (s) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  function search() {
    find.value = '';
    panel('search', 'Search the shop', catalog.length + ' pieces', catalog);
  }
  find.oninput = () => {
    const terms = simple(find.value).trim().split(/\s+/);
    const matches = catalog.filter((p) =>
      terms.every((t) => simple([p.name, p.terms, p.design, p.type].join(' ')).includes(t)),
    );
    list(matches);
    $('#note').textContent = matches.length
      ? matches.length + (matches.length === 1 ? ' piece' : ' pieces')
      : 'No matches. Try “tee”, “Lucha” or “Vinyl”.';
  };
  function menu() {
    panel('menu', 'Santo Desmadre', 'Streetwear × Music');
    for (const [label, fn] of [
      [fit ? 'Your mix' : 'Find my fit', openMix],
      ['Saved pieces (' + saved.size + ')', openSaved],
      ['Search the shop', search],
      ['Bundles · Combos', '#duos'],
      ['Shop the OGs', '#collection'],
      ['Full shop', '#shop'],
      ['Playlists', '#music'],
      ['Lookbook', '#lookbook'],
    ]) {
      const b = document.createElement('button');
      b.className = 'result';
      b.textContent = label + ' ↗';
      b.onclick = () => {
        if (typeof fn === 'string') {
          drawer.close();
          if (fn === '#shop') resetShop();
          document.querySelector(fn).scrollIntoView();
        } else fn();
      };
      results.append(b);
    }
  }
  function action(b) {
    const a = b.dataset.do;
    if (a === 'open') openLook(at);
    else if (a === 'bag') document.querySelector('.open-bag').click();
    else if (a === 'flip') {
      change(at, side === 'a' ? 'b' : 'a');
      focusTurn(b.closest('.turntable'));
    } else if (a === 'prev' || a === 'next') change(at + (a === 'prev' ? -1 : 1));
    else if (a.startsWith('pick')) change(+a.slice(-1));
    else ({ menu, search, fit: openMix, saved: openSaved })[a]();
  }
  $$('[data-do]').forEach((b) => {
    b.addEventListener('click', () => action(b));
    b.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (!e.repeat) action(b);
      }
    });
  });
  $$('[data-pair]').forEach((b) => (b.onclick = () => openLook(+b.dataset.pair)));
  const hero = $('#top');
  hero.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      change(at + (e.key === 'ArrowLeft' ? -1 : 1));
      if (e.target.closest('.scene')) focusTurn(e.target.closest('.turntable'));
    }
  });
  let touch;
  hero.addEventListener(
    'touchstart',
    (e) => {
      touch = e.touches.length === 1 ? e.touches[0] : null;
    },
    { passive: true },
  );
  hero.addEventListener(
    'touchend',
    (e) => {
      if (!touch) return;
      const dx = e.changedTouches[0].clientX - touch.clientX,
        dy = e.changedTouches[0].clientY - touch.clientY;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (e.cancelable) e.preventDefault();
        change(at + (dx < 0 ? 1 : -1));
      }
      touch = null;
    },
    { passive: false },
  );
  $$('[data-filter]').forEach(
    (b) =>
      (b.onclick = () => {
        const kind = b.dataset.filter;
        $$('[data-filter]').forEach((t) => t.setAttribute('aria-pressed', String(b === t)));
        $$('.item').forEach(
          (t) => (t.hidden = kind !== 'all' && !t.dataset.kind.split(' ').includes(kind)),
        );
        $('.tribute-note').hidden = kind !== 'tu-lugar';
        $('.rest').hidden = kind !== 'all';
      }),
  );
  function openCollection() {
    const filter = { '#tu-lugar-sigue-aqui': 'tu-lugar', '#coqui': 'coqui', '#bendita-fiebre': 'bendita-fiebre' }[location.hash];
    if (filter) {
      $('[data-filter="' + filter + '"]').click();
      $('.filters').scrollIntoView();
    }
  }
  window.addEventListener('hashchange', openCollection);
  openCollection();
  refresh();
  const mast = document.querySelector('.mast');
  const observer = new IntersectionObserver(([entry]) => {
    mast.classList.toggle('below-sleeve', entry.boundingClientRect.bottom <= 0);
  });
  observer.observe(hero);
  const count = document.querySelector('[data-header-count]');
  const reflectBag = () => {
    for (const bag of $$('[data-do="bag"]')) {
      const n = Number(count.textContent) || 0;
      bag.setAttribute('aria-label', 'Open bag, ' + n + (n === 1 ? ' item' : ' items'));
      const label = bag.querySelector('text');
      if (label) label.textContent = n ? 'Bag (' + n + ')' : 'Your bag';
      bag.classList.toggle('has-items', n > 0);
    }
  };
  new MutationObserver(reflectBag).observe(count, { childList: true });
  reflectBag();
  return paintHearts;
}
