// Merch shop client: product cards add to a bag; the bag sends the cart to the checkout Worker,
// which owns prices and returns a Stripe Checkout URL. Renders only when the page is built with
// PUBLIC_MERCH_LIVE=true (live Worker) or PUBLIC_MERCH_TEST_PREVIEW=true (test Worker).
export {};

const shop = document.querySelector<HTMLElement>('[data-shop]');
const api = shop?.dataset.api ?? '';
const pathPrefix = shop?.dataset.pathPrefix ?? '';
const isLive = shop?.dataset.mode === 'live';
const label = isLive ? '' : 'test ';
const STORAGE_KEY = isLive ? 'sd-bag' : 'sd-bag-test';
const MAX_QTY = 5;
const MAX_LINES = 10;
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

// The Worker needs a US destination to quote shipping. US Standard rates are flat across states,
// and Stripe Checkout collects the real address; the Worker re-quotes against it after payment
// and flags any undercharge for review, so a default quote destination is safe here.
const QUOTE_DESTINATION = { state: 'AZ', zip: '85001' };

interface BagLine { id: string; name: string; size: string; cents: number; image: string; quantity: number }

function loadBag(): BagLine[] {
  try {
    const raw = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((l) => l && typeof l.id === 'string' && Number.isInteger(l.quantity)) : [];
  } catch { return []; }
}
function saveBag(bag: BagLine[]) {
  try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(bag)); } catch { /* private mode */ }
}

function showCheckoutOutcome(outcome: HTMLElement, clearBag: () => void) {
  const params = new URLSearchParams(window.location.search);
  const result = params.get('checkout');
  const messages: Record<string, string> = {
    success: isLive
      ? 'Thank you, your order is in. Stripe will email your receipt.'
      : 'Test payment complete. No real order was placed.',
    cancelled: `${isLive ? 'Checkout' : 'Test checkout'} was cancelled and you were not charged. Your bag is still here.`,
  };
  const message = result ? messages[result] : undefined;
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
  if (response.status === 400) {
    try {
      const data = await response.json();
      if (data?.error === 'Invalid cart') return 'Please check your bag: up to 5 of each item.';
    } catch { /* fall through */ }
  }
  return `Checkout is temporarily unavailable. Please try again in a moment.`;
}

if (shop && /^https:\/\//.test(api)) {
  const bagEl = shop.querySelector<HTMLElement>('[data-bag]');
  const itemsEl = shop.querySelector<HTMLElement>('[data-bag-items]');
  const countEl = shop.querySelector<HTMLElement>('[data-bag-count]');
  const subtotalEl = shop.querySelector<HTMLElement>('[data-bag-subtotal]');
  const checkoutBtn = shop.querySelector<HTMLButtonElement>('[data-checkout]');
  const statusEl = shop.querySelector<HTMLElement>('[data-shop-status]');
  const outcomeEl = shop.querySelector<HTMLElement>('[data-shop-outcome]');
  let bag = loadBag();
  let busy = false;

  const render = () => {
    if (!bagEl || !itemsEl || !countEl || !subtotalEl || !checkoutBtn) return;
    const count = bag.reduce((n, l) => n + l.quantity, 0);
    const subtotal = bag.reduce((n, l) => n + l.cents * l.quantity, 0);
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
      remove.addEventListener('click', () => { bag = bag.filter((l) => l.id !== line.id); saveBag(bag); render(); });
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

    form.addEventListener('change', () => {
      const v = selected();
      if (v && priceEl) priceEl.textContent = usd.format(Number(v.dataset.cents) / 100).replace('.00', '');
    });

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const v = selected();
      const qty = Number((form.elements.namedItem('quantity') as HTMLSelectElement).value) || 1;
      if (!v || !statusEl) return;
      const existing = bag.find((l) => l.id === v.value);
      if (existing) {
        existing.quantity = Math.min(MAX_QTY, existing.quantity + qty);
      } else {
        if (bag.length >= MAX_LINES) { statusEl.textContent = 'Your bag is full. Check out or remove an item first.'; return; }
        bag.push({ id: v.value, name, size: v.dataset.label ?? '', cents: Number(v.dataset.cents), image, quantity: Math.min(MAX_QTY, qty) });
      }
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
    busy = true;
    checkoutBtn.disabled = true;
    checkoutBtn.setAttribute('aria-busy', 'true');
    statusEl.textContent = `Opening secure ${label}checkout…`;
    try {
      const response = await fetch(`${api}${pathPrefix}checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: bag.map((l) => ({ id: l.id, quantity: l.quantity })), destination: QUOTE_DESTINATION }),
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) { statusEl.textContent = await errorMessage(response); return; }
      const data = await response.json();
      const url = new URL(data.url);
      if (url.protocol !== 'https:' || url.hostname !== 'checkout.stripe.com') throw new Error('Invalid checkout');
      leaving = true;
      window.location.assign(url.href);
    } catch {
      statusEl.textContent = 'Checkout is temporarily unavailable. Please try again in a moment.';
    } finally {
      if (!leaving) { busy = false; checkoutBtn.removeAttribute('aria-busy'); checkoutBtn.disabled = bag.length === 0; }
    }
  });

  // Coming back from Stripe with the Back button restores the page from cache: re-enable checkout.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && checkoutBtn) {
      busy = false; leaving = false;
      checkoutBtn.removeAttribute('aria-busy');
      checkoutBtn.disabled = bag.length === 0;
      if (statusEl) statusEl.textContent = '';
    }
  });

  if (outcomeEl) showCheckoutOutcome(outcomeEl, () => { bag = []; saveBag(bag); });
  render();
}
