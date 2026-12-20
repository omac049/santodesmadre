import { track } from './analytics';

const shop = document.querySelector<HTMLElement>('[data-shop]');
const api = shop?.dataset.api ?? '';
const pathPrefix = shop?.dataset.pathPrefix ?? '';
const isLive = shop?.dataset.mode === 'live';

const studio = shop?.dataset.mode === 'studio' && location.origin === 'http://127.0.0.1:4318';
const STORAGE_KEY = studio ? 'sd-str-stage' : isLive ? 'sd-bag' : 'sd-bag-test';
const MAX_QTY = 5;
const MAX_LINES = 10;
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

interface BagLine { id: string; name: string; size: string; cents: number; image: string; quantity: number }

function loadBag(): BagLine[] {
  try {
    const raw = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || '[]');
    const restored: BagLine[] = [];
    if (!Array.isArray(raw)) return restored;
    const variants = new Map(Array.from(document.querySelectorAll<HTMLInputElement>('[data-product-form] input[name="variant"]'), v => [v.value, v]));
    for (const row of raw) {
      const v = variants.get(row?.id);
      const card = v?.closest('[data-product]');
      if (!v || v.disabled || !card || !Number.isInteger(row.quantity) || row.quantity < 1 || row.quantity > MAX_QTY) continue;
      restored.push({
        id: v.value, quantity: row.quantity, cents: Number(v.dataset.cents), size: v.dataset.label ?? '',
        name: card.querySelector('.product-name')?.textContent?.trim() ?? '',
        image: v.dataset.photo ?? card.querySelector('.product-media img')?.getAttribute('src') ?? '',
      });
      variants.delete(v.value);
      if (restored.length === MAX_LINES) break;
    }
    return restored;
  } catch { return []; }
}
function saveBag(bag: BagLine[]) {
  try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(bag.map(({ id, quantity }) => ({ id, quantity })))); } catch { /* private mode */ }
}

function showCheckoutOutcome(outcome: HTMLElement, clearBag: () => void) {
  const params = new URLSearchParams(window.location.search);
  const result = params.get('checkout');
  const messages: Record<string, string> = {
    success: isLive
      ? 'Thanks for visiting checkout. Check your email for a Stripe receipt to confirm payment.'
      : 'Test payment complete. No real order was placed.',
    cancelled: `${isLive ? 'Checkout' : 'Test checkout'} was cancelled and you were not charged. Your bag is still here.`,
  };
  const message = result && Object.hasOwn(messages, result) ? messages[result] : undefined;
  if (!message) return;
  if (result === 'success') clearBag();
  outcome.textContent = message;
  outcome.hidden = false;
  outcome.focus();
  params.delete('checkout');
  const query = params.toString();
  history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
}

async function errorMessage(response: Response): Promise<string> {
  if (response.status === 429) return 'Too many tries in a short time. Please wait a minute and try again.';
  if (response.status === 409) return 'One or more items are on hold. Please review your bag.';
  if (response.status === 400) {
    try {
      const data = await response.json();
      if (data?.error === 'Valid US state and five-digit ZIP required') return 'Check your US state and ZIP code.';
      if (data?.error === 'Invalid cart') return 'Please check your bag: up to 5 of each item.';
    } catch { /* fall through */ }
  }
  return `Checkout is temporarily unavailable. Please try again in a moment.`;
}

if (shop && ((studio && !api && pathPrefix === '/studio/') ||
    (shop.dataset.mode !== 'studio' && api.startsWith('https://') && pathPrefix === (isLive ? '/api/' : '/api/test-')))) {
  const bagEl = shop.querySelector<HTMLElement>('[data-bag]');
  const itemsEl = shop.querySelector<HTMLElement>('[data-bag-items]');
  const countEl = shop.querySelector<HTMLElement>('[data-bag-count]');
  const subtotalEl = shop.querySelector<HTMLElement>('[data-bag-subtotal]');
  const checkoutBtn = shop.querySelector<HTMLButtonElement>('[data-checkout]');
  const statusEl = shop.querySelector<HTMLElement>('[data-shop-status]');
  const outcomeEl = shop.querySelector<HTMLElement>('[data-shop-outcome]');
  const toggle = shop.querySelector<HTMLButtonElement>('.toggle-bag');
  toggle?.addEventListener('click', () => {
    const expanded = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded',String(expanded));
    toggle.textContent = expanded ? 'Hide bag' : 'View bag';
  });
  let bag = loadBag();
  let busy = false;

  const state = shop.querySelector<HTMLInputElement>('[data-state]')!;
  const zip = shop.querySelector<HTMLInputElement>('[data-zip]')!;
  const address = shop.querySelector<HTMLElement>('[data-address]');
  const street = shop.querySelector<HTMLInputElement>('[data-street]');
  const city = shop.querySelector<HTMLInputElement>('[data-city]');
  const wantsAddress = () => isLive && bag.some(({id}) => /^(?:sticker-)?str-/.test(id));
  const quote = shop.querySelector<HTMLButtonElement>('[data-quote]');
  const estimate = shop.querySelector<HTMLElement>('[data-estimate]');
  let revision = 0;
  const invalidateQuote = () => {
    revision++;
    if (estimate) estimate.textContent = '';
    if (quote) quote.disabled = !bag.length || busy;
    if (statusEl && !busy) statusEl.textContent = '';
  };
  for (const input of [state, zip, street, city]) input?.addEventListener('input', invalidateQuote);

  const payload = (checkout = false) => {
    const destination = { state: state.value.trim().toUpperCase(), zip: zip.value.trim() };
    if (!/^[A-Z]{2}$/.test(destination.state) || !/^\d{5}$/.test(destination.zip)) {
      if (toggle?.getAttribute('aria-expanded') === 'false') toggle.click();
      if (statusEl) statusEl.textContent = 'Enter your two-letter US state and five-digit ZIP.';
      (/^[A-Z]{2}$/.test(destination.state) ? zip : state).focus();
      return null;
    }
    const lines = bag.map(({id, quantity}) => ({id, quantity}));
    if (checkout && wantsAddress()) {
      const address1 = street?.value.trim(), town = city?.value.trim();
      if (!address1 || address1.length < 3 || !town || town.length < 2) {
        if (statusEl) statusEl.textContent = 'Enter a street address and city to check delivery costs.';
        (!address1 || address1.length < 3 ? street : city)?.focus();
        return null;
      }
      return JSON.stringify({items: lines, destination: {...destination, address1, city: town}});
    }
    return JSON.stringify({items: lines, destination});
  };
  quote?.addEventListener('click', async () => {
    if (!estimate || !statusEl || busy || !bag.length) return;
    const body = payload();
    if (!body) return;
    const current = ++revision;
    quote.disabled = true;
    estimate.textContent = 'Checking…';
    statusEl.textContent = '';
    try {
      const response = await fetch(api + pathPrefix + 'shipping', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        const message = await errorMessage(response);
        if (revision === current) { estimate.textContent = ''; statusEl.textContent = message; }
        return;
      }
      const { shipping_cents: cents, currency } = await response.json();
      if (currency !== 'usd' || !Number.isSafeInteger(cents) || cents < 0) throw Error('Invalid rate');
      if (revision === current) estimate.textContent = usd.format(cents / 100);
    } catch {
      if (revision === current) estimate.textContent = 'Try again';
    } finally {
      if (revision === current) quote.disabled = false;
    }
  });

  const render = () => {
    invalidateQuote();
    if (!bagEl || !itemsEl || !countEl || !subtotalEl || !checkoutBtn) return;
    const count = bag.reduce((n, l) => n + l.quantity, 0);
    const subtotal = bag.reduce((n, l) => n + l.cents * l.quantity, 0);
    if (address) {
      address.hidden = !wantsAddress();
      if (address.hidden && street && city) street.value = city.value = '';
    }
    bagEl.toggleAttribute('data-empty', count === 0);
    if (!busy) checkoutBtn.disabled = count === 0;
    countEl.textContent = `${count} item${count === 1 ? '' : 's'}`;
    subtotalEl.textContent = usd.format(subtotal / 100);
    checkoutBtn.innerHTML = `Checkout (${count}) <span aria-hidden="true">→</span>`;
    itemsEl.replaceChildren(...bag.map((line) => {
      const li = document.createElement('li');
      li.className = 'bag-item';
      const img = document.createElement('img');
      img.src = line.image; img.alt = ''; img.width = 48; img.height = 48;
      const mid = document.createElement('div');
      const name = document.createElement('div'); name.className = 'bag-item-name'; name.textContent = line.name;
      const meta = document.createElement('div'); meta.className = 'bag-item-meta'; meta.textContent = `${line.size} · Qty ${line.quantity}`;
      mid.append(name, meta);
      const side = document.createElement('div'); side.className = 'bag-item-side';
      const price = document.createElement('div'); price.textContent = usd.format((line.cents * line.quantity) / 100);
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'bag-remove'; remove.textContent = 'Remove';
      remove.setAttribute('aria-label', `Remove ${line.name} ${line.size}`);
      remove.addEventListener('click', () => { if (busy) return; bag = bag.filter((l) => l.id !== line.id); saveBag(bag); render(); });
      side.append(price, remove);
      li.append(img, mid, side);
      return li;
    }));
  };

  shop.querySelectorAll<HTMLFormElement>('[data-product-form]').forEach((form) => {
    const card = form.closest<HTMLElement>('[data-product]');
    const priceEl = card?.querySelector<HTMLElement>('[data-price]');
    const name = card?.querySelector('.product-name')?.textContent?.trim() ?? '';
    const image = card?.querySelector<HTMLImageElement>('.product-media img')?.getAttribute('src') ?? '';
    const addBtn = form.querySelector<HTMLButtonElement>('.add-button');
    const selected = () => form.querySelector<HTMLInputElement>('input[name="variant"]:checked, input[type="hidden"][name="variant"]');

    card?.querySelector('.view')?.addEventListener('click', () => {
      const v = selected();
      if (v) track('view_item', [{ id: v.value, quantity: 1, cents: Number(v.dataset.cents), name }]);
    });
    form.addEventListener('change', () => {
      const v = selected();
      const picture = card?.querySelector<HTMLImageElement>('dialog img')
      if (picture && v?.dataset.photo) picture.src=v.dataset.photo
      if (v && priceEl) priceEl.textContent = usd.format(Number(v.dataset.cents) / 100).replace('.00', '');
    });

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const v = selected();
      const qty = Number((form.elements.namedItem('quantity') as HTMLSelectElement).value) || 1;
      if (busy || !v || v.disabled || !statusEl) return;
      const existing = bag.find((l) => l.id === v.value);
      const previousQuantity = existing?.quantity ?? 0;
      if (existing) {
        existing.quantity = Math.min(MAX_QTY, existing.quantity + qty);
      } else {
        if (bag.length >= MAX_LINES) { statusEl.textContent = 'Your bag is full. Check out or remove an item first.'; return; }
        bag.push({ id: v.value, name, size: v.dataset.label ?? '', cents: Number(v.dataset.cents), image: v.dataset.photo || image, quantity: Math.min(MAX_QTY, qty) });
      }
      const added = Math.min(MAX_QTY - previousQuantity, qty);
      if (added > 0) track('add_to_cart', [{ id: v.value, quantity: added, cents: Number(v.dataset.cents), name }]);
      saveBag(bag);
      render();
      statusEl.textContent = existing && existing.quantity === MAX_QTY ? `Added. ${MAX_QTY} is the most per size.` : `Added ${name} to your bag.`;
      if (addBtn) {
        addBtn.textContent = 'Added ✓';
        addBtn.classList.add('is-added');
        window.setTimeout(() => { addBtn.textContent = 'Add to bag'; addBtn.classList.remove('is-added'); }, 1400);
      }
    });
  });

  let leaving = false;
  checkoutBtn?.addEventListener('click', async () => {
    if (!bag.length || !statusEl || busy) return;
    const body = payload(true);
    if (!body) return;
    if (street && city) street.disabled = city.disabled = true;
    busy = true;
    invalidateQuote();
    state.disabled = zip.disabled = true;
    checkoutBtn.disabled = true;
    checkoutBtn.setAttribute('aria-busy', 'true');
    statusEl.textContent = studio ? 'Checking estimate…' : 'Opening secure checkout…';
    try {
      const response = await fetch(`${api}${pathPrefix}checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) { statusEl.textContent = await errorMessage(response); return; }
      const data = await response.json();
      if (studio) {
        if (!data.test || data.release !== false || !Number.isFinite(data.margin)) throw Error('Invalid result');
        statusEl.textContent = data.margin.toFixed(2) + '% projected margin. ' + data.message;
      } else {
        const url = new URL(data.url);
        if (url.origin !== 'https://checkout.stripe.com' || url.username || url.password) throw Error('Invalid checkout');
        track('begin_checkout', bag);
        leaving = true;
        window.location.assign(url.href);
      }
    } catch {
      statusEl.textContent = 'Checkout is temporarily unavailable. Please try again in a moment.';
    } finally {
      if (!leaving && street && city) street.disabled = city.disabled = false;
      if (!leaving) { busy = state.disabled = zip.disabled = false; if (quote) quote.disabled = false; checkoutBtn.removeAttribute('aria-busy'); checkoutBtn.disabled = bag.length === 0; }
    }
  });

  // Coming back from Stripe with the Back button restores the page from cache: re-enable checkout.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && checkoutBtn) {
      busy = state.disabled = zip.disabled = false; leaving = false;
      if (street && city) street.disabled = city.disabled = false;
      invalidateQuote();
      checkoutBtn.removeAttribute('aria-busy');
      checkoutBtn.disabled = bag.length === 0;
      if (statusEl) statusEl.textContent = '';
    }
  });

  if (outcomeEl) showCheckoutOutcome(outcomeEl, () => { bag = []; saveBag(bag); });
  render();
}
