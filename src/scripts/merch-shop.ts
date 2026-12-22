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
    if (!Array.isArray(raw) || !raw.length) return restored;
    const catalog = document.getElementById('bag-catalog');
    const lines = new Map<string, Omit<BagLine, 'quantity'>>();
    if (catalog) {
      for (const [id, cents, size, name, image] of JSON.parse(catalog.textContent || '[]')) {
        lines.set(id, { id, cents, size, name, image });
      }
    }
    const variants = new Map(Array.from(document.querySelectorAll<HTMLInputElement>('[data-product-form] input[name="variant"]'), v => [v.value, v]));
    for (const row of raw) {
      if (!Number.isInteger(row?.quantity) || row.quantity < 1 || row.quantity > MAX_QTY) continue;
      const v = variants.get(row.id);
      const card = v?.closest('[data-product]');
      const line = catalog ? lines.get(row.id) : v && !v.disabled && card ? {
        id: v.value, cents: Number(v.dataset.cents), size: v.dataset.label ?? '',
        name: card.querySelector('.product-name')?.textContent?.trim() ?? '',
        image: v.dataset.photo ?? card.querySelector('.product-media img')?.getAttribute('src') ?? '',
      } : undefined;
      if (!line) continue;
      restored.push({ ...line, quantity: row.quantity });
      lines.delete(line.id);
      variants.delete(line.id);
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
  const raw = params.get('checkout');
  const result = !isLive && raw?.startsWith('test-') ? raw.slice(5) : raw;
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
  if ([409,400,503].includes(response.status)) {
    try {
      const data = await response.json();
      const reasons: Record<string,string> = {
        invalid_coupon: 'Check the code or remove it and check your total again.',
        coupon_excluded: 'PRIMERA10 excludes bags with stickers or the Tu Lugar tee. Remove the code and check again.',
        coupon_unavailable: 'PRIMERA10 isn’t available for this order. Remove the code and check your total again.',
        session_open: 'Stripe checkout is already open. Check your browser tabs or history for checkout.stripe.com. If you paid, check for a receipt before trying again. Unpaid checkouts expire about 35 minutes after opening.',
        offer_hold: 'We can’t verify this offer for your bag. Check your address or try a different combination.',
        email_required: 'Enter a valid email for checkout.',
        address_required: 'Check your street address and city.',
        requote: 'The total changed. Please check offers and shipping again.',
        refresh_shop: 'Refresh the shop to check the latest offers.',
        offers_unavailable: 'We couldn’t verify this total. Please try again shortly.',
      };
      if (Object.hasOwn(reasons,data?.error)) return reasons[data.error];
      if (response.status === 409) return 'One or more items are on hold. Please review your bag.';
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
  const offers = shop.dataset.offers === 'sd65-v1';
  const email = shop.querySelector<HTMLInputElement>('[data-email]');
  const code = shop.querySelector<HTMLInputElement>('[data-coupon]');
  const clear = shop.querySelector<HTMLButtonElement>('[data-clear-code]');
  const progress = shop.querySelector<HTMLElement>('[data-progress]');
  const meter = shop.querySelector<HTMLProgressElement>('.bag-offers progress');
  let confirmed: {expected_cents:number,expected_shipping:number,expected_discount:number} | null = null;
  const wantsAddress = () => offers || (isLive && bag.some(({id}) => /^(?:sticker-)?str-/.test(id)));
  const quote = shop.querySelector<HTMLButtonElement>('[data-quote]');
  const hint = shop.querySelector<HTMLElement>('[data-quote-hint]');
  const resume = shop.querySelector<HTMLAnchorElement>('[data-stripe-link]');
  // This link belongs only to the current page and cart. Never store or log the session URL.
  let expiresAt = 0;
  let expiryTimer: number | undefined;
  const forgetLink = () => {
    window.clearTimeout(expiryTimer);
    expiresAt = 0;
    resume?.removeAttribute('href');
    if (resume) resume.hidden = true;
    bagEl?.removeAttribute('data-resume');
  };
  const showStatus = () => {
    if (bagEl?.hasAttribute('open')) statusEl?.scrollIntoView({ block: 'nearest' });
  };
  const estimate = shop.querySelector<HTMLElement>('[data-estimate]');
  let revision = 0;
  const invalidateQuote = () => {
    forgetLink();
    if (hint) hint.hidden = busy;
    revision++;
    confirmed = null;
    if (offers && checkoutBtn) checkoutBtn.disabled = true;
    if (clear) clear.hidden = !code?.value;

    if (estimate) estimate.textContent = '';
    if (quote) quote.disabled = !bag.length || busy;
    if (statusEl && !busy) statusEl.textContent = '';
  };
  clear?.addEventListener('click', () => {
    if (busy || !code) return;
    code.value = '';
    invalidateQuote();
    quote?.focus();
  });
  for (const input of [state, zip, street, city, email, code]) input?.addEventListener('input', invalidateQuote);

  const payload = (checkout = false) => {
    const destination = { state: state.value.trim().toUpperCase(), zip: zip.value.trim() };
    if (!/^[A-Z]{2}$/.test(destination.state) || !/^\d{5}$/.test(destination.zip)) {
      if (toggle?.getAttribute('aria-expanded') === 'false') toggle.click();
      if (statusEl) statusEl.textContent = 'Enter your two-letter US state and five-digit ZIP.';
      (/^[A-Z]{2}$/.test(destination.state) ? zip : state).focus();
      return null;
    }
    const lines = bag.map(({id, quantity}) => ({id, quantity}));
    if ((offers || checkout) && wantsAddress()) {
      const address1 = street?.value.trim(), town = city?.value.trim();
      if (!address1 || address1.length < 3 || !town || town.length < 2) {
        if (statusEl) statusEl.textContent = 'Enter a street address and city to check delivery costs.';
        (!address1 || address1.length < 3 ? street : city)?.focus();
        return null;
      }
      if (offers && (!email?.reportValidity() || (checkout && !confirmed))) return null;
      const fields = offers ? {email:email?.value.trim(),coupon:code?.value.trim(),ruleset:shop.dataset.offers,
        ...(checkout ? confirmed : {})} : {};
      return JSON.stringify({items: lines, destination: {...destination, address1, city: town}, ...fields});
    }
    return JSON.stringify({items: lines, destination});
  };
  quote?.addEventListener('click', async () => {
    if (!estimate || !statusEl || busy || !bag.length) return;
    invalidateQuote();
    const body = payload();
    if (!body) return;
    const current = ++revision;
    quote.disabled = true;
    estimate.textContent = 'Checking…';
    statusEl.textContent = '';
    try {
      const response = await fetch(api + pathPrefix + 'shipping', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(offers ? 45000 : 15000),
      });
      if (!response.ok) {
        const message = await errorMessage(response);
        if (revision === current) { estimate.textContent = ''; statusEl.textContent = message; showStatus(); }
        return;
      }
      const { shipping_cents: cents, currency, discount_cents: discount, subtotal_cents: subtotal, due_cents: due, ruleset } = await response.json();
      if (currency !== 'usd' || !Number.isSafeInteger(cents) || cents < 0) throw Error('Invalid rate');
      if (revision !== current) return;
      if (offers && checkoutBtn) {
        const expectedSubtotal = bag.reduce((n,l) => n+l.cents*l.quantity,0);
        if (ruleset !== shop.dataset.offers || subtotal !== expectedSubtotal ||
            discount !== (code?.value.trim() ? Math.round(subtotal/10) : 0) ||
            (subtotal >= 6500 && cents !== 0) || due !== subtotal-discount+cents) throw Error('Check quote');
        confirmed = {expected_cents:due,expected_shipping:cents,expected_discount:discount};
        estimate.textContent = [
          discount ? 'PRIMERA10  −'+usd.format(discount/100) : '',
          'Standard shipping  '+(cents ? usd.format(cents/100) : 'Free'),
          'Total before tax  '+usd.format(due/100)
        ].filter(Boolean).join('\n');
        checkoutBtn.disabled = false;
        if (hint) hint.hidden = true;
        checkoutBtn.scrollIntoView({ block: 'nearest' });
      } else estimate.textContent = usd.format(cents / 100);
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
    if (progress && meter) {
      meter.value = Math.min(subtotal,6500);
      progress.textContent = subtotal >= 6500 ? 'You’ve reached free US shipping' :
        usd.format((6500-subtotal)/100)+' away from free US shipping';
    }
    if (address) {
      address.hidden = !wantsAddress();
      if (address.hidden && street && city) street.value = city.value = '';
    }
    bagEl.toggleAttribute('data-empty', count === 0);
    if (!busy) checkoutBtn.disabled = offers || count === 0;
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

    const detail = card?.querySelector('.piece-panel');
    if (detail) {
      const requested = new URLSearchParams(location.search).get('variant');
      const match = Array.from(form.querySelectorAll<HTMLInputElement>('input[type="radio"]:enabled'))
        .find(option => option.value === requested);
      if (match) match.checked = true;
      const v = selected();
      if (v) track('view_item', [{ id: v.value, quantity: 1, cents: Number(v.dataset.cents), name }]);
    }
    card?.querySelector('.view')?.addEventListener('click', () => {
      const v = selected();
      if (v) track('view_item', [{ id: v.value, quantity: 1, cents: Number(v.dataset.cents), name }]);
    });
    const updateVariant = (event?: Event) => {
      const v = selected();
      const picture = card?.querySelector<HTMLImageElement>('dialog img, .piece-panel img');
      if (event?.target instanceof HTMLInputElement && v && v.type === 'radio') {
        if (detail) {
          const link = new URL(location.href);
          link.searchParams.set('variant', v.value);
          history.replaceState(history.state, '', link);
        } else {
          const link = card?.querySelector<HTMLAnchorElement>('.full-piece');
          if (link) link.search = new URLSearchParams({ variant: v.value }).toString();
        }
      }
      if (picture && v?.dataset.photo) picture.src=v.dataset.photo
      if (v && priceEl) priceEl.textContent = usd.format(Number(v.dataset.cents) / 100).replace('.00', '');
    };
    form.addEventListener('change', updateVariant);
    if (detail) updateVariant();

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

  const unlock = () => {
    busy = false;
    for (const field of [email, code, clear, street, city, state, zip]) if (field) field.disabled = false;
    if (quote) quote.disabled = !bag.length;
    checkoutBtn?.removeAttribute('aria-busy');
    if (checkoutBtn) checkoutBtn.disabled = offers || !bag.length || !!expiresAt;
    if (hint) hint.hidden = !!expiresAt;
  };
  const expireLink = () => {
    if (!expiresAt || Date.now() < expiresAt) return;
    invalidateQuote();
    if (statusEl) statusEl.textContent = 'Check your email for a receipt. If you haven’t paid, check shipping again.';
  };
  resume?.addEventListener('click', event => {
    expireLink();
    if (!expiresAt) event.preventDefault();
  });
  document.addEventListener('visibilitychange', expireLink);
  checkoutBtn?.addEventListener('click', async () => {
    if (!bag.length || !statusEl || busy || expiresAt) return;
    const body = payload(true);
    if (!body) return;
    if (street && city) street.disabled = city.disabled = true;
    for (const field of [email, code, clear]) if (field) field.disabled = true;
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
        signal: AbortSignal.timeout(offers ? 55000 : 20000),
      });
      if (!response.ok) { statusEl.textContent = await errorMessage(response); return; }
      const data = await response.json();
      if (studio) {
        if (!data.test || data.release !== false || !Number.isFinite(data.margin)) throw Error('Invalid result');
        statusEl.textContent = data.margin.toFixed(2) + '% projected margin. ' + data.message;
      } else {
        const url = new URL(data.url);
        if (url.origin !== 'https://checkout.stripe.com' || url.username || url.password) throw Error('Invalid checkout');
        // Offer a normal user-initiated navigation if the automatic one stalls.
        if (resume) {
          expiresAt = Date.now() + 35 * 60_000;
          expiryTimer = window.setTimeout(expireLink, 35 * 60_000);
          resume.href = url.href;
          resume.hidden = false;
          bagEl?.setAttribute('data-resume', '');
          statusEl.textContent = 'If Stripe didn’t open, tap Continue to Stripe to resume this checkout.';
          showStatus();
        }
        track('begin_checkout', bag);
        window.location.assign(url.href);
      }
    } catch {
      if (!expiresAt) statusEl.textContent = 'Checkout is temporarily unavailable. Please try again in a moment.';
    } finally {
      unlock();
      showStatus();
    }
  });

  // Coming back from Stripe with the Back button restores the page from cache: re-enable checkout.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && checkoutBtn) {
      unlock();
      // Restore cross-page changes without discarding an active Stripe resume link
      // when the customer comes straight back to an unchanged bag.
      const restored = loadBag();
      if (restored.length !== bag.length || restored.some((line, i) => line.id !== bag[i].id || line.quantity !== bag[i].quantity)) {
        bag = restored;
        render();
      } else if (expiresAt) expireLink();
      else invalidateQuote();
    }
  });

  if (outcomeEl) showCheckoutOutcome(outcomeEl, () => { bag = []; saveBag(bag); });
  render();
}
