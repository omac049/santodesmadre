import { initDuos } from './duos';
import { track } from './analytics';

const shop = document.querySelector<HTMLElement>('[data-shop]');
const api = shop?.dataset.api ?? '';
const pathPrefix = shop?.dataset.pathPrefix ?? '';
const isLive = shop?.dataset.mode === 'live';

const studio = shop?.dataset.mode === 'studio' && location.origin === 'http://127.0.0.1:4318';
const STORAGE_KEY = studio ? 'sd-str-stage' : isLive ? 'sd-bag' : 'sd-bag-test';
const MAX_QTY = 5;
const MAX_LINES = 10;
const BAG_DAYS = 30;
// Lets this browser replace its own unpaid Stripe pages. Kept for a day.
const RESUME_KEY = STORAGE_KEY + '-resume';
// What this tab took to Stripe, so a completed payment removes only those items.
const SENT_KEY = STORAGE_KEY + '-sent';
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

interface BagLine { id: string; name: string; size: string; cents: number; image: string; quantity: number }

function loadBag(): BagLine[] {
  try {
    // Older visits kept the bag for one tab only.
    const kept = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    const fresh = kept && Date.now() - kept.saved < BAG_DAYS * 86_400_000;
    if (kept && !fresh) localStorage.removeItem(STORAGE_KEY);
    const raw = kept ? (fresh ? kept.lines : []) : JSON.parse(sessionStorage.getItem(STORAGE_KEY) || '[]');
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
  try {
    sessionStorage.removeItem(STORAGE_KEY);
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ saved: Date.now(), lines: bag.map(({ id, quantity }) => ({ id, quantity })) }));
  } catch { /* private mode */ }
}

const MAX_RESUME = 8;
function readResume(): { saved: number; token: string }[] {
  try {
    const kept = JSON.parse(localStorage.getItem(RESUME_KEY) || '[]');
    return Array.isArray(kept) ? kept.filter((row) => Date.now() - row?.saved < 86_400_000) : [];
  } catch { return []; }
}
const loadResume = () => readResume().map((row) => row.token);
// Changes whenever any tab opens a payment page. A code can come and go while another tab is waiting; this stays.
const OPENED_KEY = STORAGE_KEY + '-opened';
const lastOpened = () => { try { return localStorage.getItem(OPENED_KEY); } catch { return null; } };
function updateResume(add?: string | null, ...drop: (string | null | undefined)[]) {
  try {
    const kept = readResume().filter((row) => row.token !== add && !drop.includes(row.token));
    if (add) {
      kept.push({ saved: Date.now(), token: add });
      localStorage.setItem(OPENED_KEY, String(Date.now()) + Math.random());
    }
    if (kept.length) localStorage.setItem(RESUME_KEY, JSON.stringify(kept.slice(-MAX_RESUME)));
    else localStorage.removeItem(RESUME_KEY);
  } catch { /* private mode */ }
}
type Sent = { ref: string | null; token: string | null; lines: { id: string; quantity: number }[] };
function readSent(): Sent[] {
  try {
    const all = JSON.parse(sessionStorage.getItem(SENT_KEY) || '[]');
    return Array.isArray(all) ? all.filter((sent) => Array.isArray(sent?.lines)) : [];
  } catch { return []; }
}
function writeSent(all: Sent[]) {
  try { sessionStorage.setItem(SENT_KEY, JSON.stringify(all.slice(-MAX_RESUME))); } catch { /* private mode */ }
}
const saveSent = (sent: Sent) => writeSent([...readSent(), sent]);
// Returns what this tab sent to the checkout it is coming back from, once.
function takeSent(ref: string | null): Sent | undefined {
  const all = readSent();
  const sent = all.find((row) => row.ref === ref);
  if (sent) writeSent(all.filter((row) => row !== sent));
  return sent;
}
const storedBag = () => { try { return localStorage.getItem(STORAGE_KEY); } catch { return null; } };

function showCheckoutOutcome(outcome: HTMLElement, removeSent: (sent: Sent) => void) {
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
  // A cancelled payment page can still be reopened and paid, so only a payment uses up its record.
  const sent = result === 'success' ? takeSent(params.get('ref')) : undefined;
  if (sent) removeSent(sent);
  outcome.textContent = message;
  outcome.hidden = false;
  outcome.focus();
  params.delete('checkout');
  params.delete('ref');
  const query = params.toString();
  history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
}

async function errorMessage(response: Response): Promise<string> {
  if (response.status === 429) return 'Too many tries in a short time. Please wait a minute and try again.';
  if ([409,400,503].includes(response.status)) {
    try {
      const data = await response.json();
      if (data?.error === 'already_paid') updateResume(null, data.resume);
      if (Array.isArray(data?.closed)) updateResume(data.code, ...data.closed);
      const reasons: Record<string,string> = {
        invalid_coupon: 'Check the code or remove it and check your total again.',
        coupon_excluded: 'PRIMERA10 excludes bags with stickers or the Tu Lugar tee. Remove the code and check again.',
        coupon_unavailable: 'PRIMERA10 isn’t available for this order. Remove the code and check your total again.',
        session_open: 'A payment page is already open for this email. Finish it in the browser where you opened it. If you just paid, check your email for a receipt. Unpaid pages close after about 35 minutes.',
        already_paid: 'Your last checkout was already paid. Check your email for a receipt. To place another order, review your bag and check out again.',
        offer_hold: 'We can’t verify this offer for your bag. Check your address or try a different combination.',
        email_required: 'Enter a valid email for checkout.',
        address_required: 'Check your name, street address and city.',
        requote: 'The total changed. Please try again to see the new total.',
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
  // The stored bag this tab last read or wrote. Storage events can arrive late, so compare directly.
  let seen = storedBag();
  const keepBag = () => { saveBag(bag); seen = storedBag(); };
  const bagMoved = () => storedBag() !== seen;
  // Picks up changes from other tabs. Returns true when there were some.
  const syncBag = () => {
    if (!bagMoved()) return false;
    bag = loadBag();
    seen = storedBag();
    render();
    return true;
  };

  const state = shop.querySelector<HTMLSelectElement>('[data-state]')!;
  const zip = shop.querySelector<HTMLInputElement>('[data-zip]')!;
  const address = shop.querySelector<HTMLElement>('[data-address]');
  const street = shop.querySelector<HTMLInputElement>('[data-street]');
  const city = shop.querySelector<HTMLInputElement>('[data-city]');
  const fullName = shop.querySelector<HTMLInputElement>('[data-name]');
  const unit = shop.querySelector<HTMLInputElement>('[data-unit]');
  const delivery = shop.querySelector<HTMLElement>('[data-delivery]');
  const early = shop.querySelector<HTMLElement>('[data-early]');
  const earlyAmount = shop.querySelector<HTMLElement>('[data-early-amount]');
  const offers = shop.dataset.offers === 'sd65-v1';
  const email = shop.querySelector<HTMLInputElement>('[data-email]');
  const code = shop.querySelector<HTMLInputElement>('[data-coupon]');
  const clear = shop.querySelector<HTMLButtonElement>('[data-clear-code]');
  const progress = shop.querySelector<HTMLElement>('[data-progress]');
  const meter = shop.querySelector<HTMLProgressElement>('.bag-offers progress');
  let confirmed: {expected_cents:number,expected_shipping:number,expected_discount:number} | null = null;
  const wantsAddress = () => offers || (isLive && bag.some(({id}) => /^(?:sticker-)?str-/.test(id)));
  const quote = shop.querySelector<HTMLButtonElement>('[data-quote]');
  const resume = shop.querySelector<HTMLAnchorElement>('[data-stripe-link]');
  // This link belongs only to the current page and cart. Never store or log the session URL.
  let expiresAt = 0;
  let linkToken: string | null = null;
  let expiryTimer: number | undefined;
  const forgetLink = () => {
    window.clearTimeout(expiryTimer);
    expiresAt = 0;
    linkToken = null;
    resume?.removeAttribute('href');
    if (resume) resume.hidden = true;
    bagEl?.removeAttribute('data-resume');
  };
  const showStatus = () => {
    if (bagEl?.hasAttribute('open')) statusEl?.scrollIntoView({ block: 'nearest' });
  };
  const estimate = shop.querySelector<HTMLElement>('[data-estimate]');
  let revision = 0;
  const fields = [email, fullName, street, unit, city, state, zip, code];
  const invalidateQuote = () => {
    forgetLink();
    revision++;
    confirmed = null;
    if (clear) clear.hidden = !code?.value;

    if (estimate) estimate.textContent = '';
    if (quote) quote.disabled = !bag.length || busy;
    if (checkoutBtn) checkoutBtn.disabled = !bag.length || busy;
    if (statusEl && !busy) statusEl.textContent = '';
  };
  clear?.addEventListener('click', () => {
    if (busy || !code) return;
    code.value = '';
    invalidateQuote();
    code.focus();
  });
  for (const input of fields) input?.addEventListener('input', invalidateQuote);

  const payload = (checkout = false, tokens = loadResume()) => {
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
      if (checkout && offers && !confirmed) return null;
      const extra = offers ? {email:email?.value.trim(),coupon:code?.value.trim(),ruleset:shop.dataset.offers,resume:tokens,
        ...(checkout ? confirmed : {})} : {};
      const person = offers ? {name:fullName?.value.trim(),address2:unit?.value.trim()} : {};
      return JSON.stringify({items: lines, destination: {...destination, address1, city: town, ...person}, ...extra});
    }
    return JSON.stringify({items: lines, destination});
  };
  // Prices the bag for this address. Returns true when the total is ready for checkout.
  const requestQuote = async (tokens = loadResume()): Promise<boolean> => {
    if (!estimate || !statusEl || !bag.length) return false;
    invalidateQuote();
    const body = payload(false, tokens);
    if (!body) return false;
    const current = ++revision;
    if (quote) quote.disabled = true;
    estimate.textContent = 'Checking shipping…';
    statusEl.textContent = '';
    try {
      const response = await fetch(api + pathPrefix + 'shipping', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(offers ? 45000 : 15000),
      });
      if (!response.ok) {
        const message = await errorMessage(response);
        if (revision === current) { estimate.textContent = ''; statusEl.textContent = message; showStatus(); }
        return false;
      }
      const { shipping_cents: cents, currency, discount_cents: discount, subtotal_cents: subtotal, due_cents: due, ruleset } = await response.json();
      if (currency !== 'usd' || !Number.isSafeInteger(cents) || cents < 0) throw Error('Invalid rate');
      if (revision !== current) return false;
      if (!offers) { estimate.textContent = 'Estimated US shipping: ' + usd.format(cents / 100); return true; }
      const expectedSubtotal = bag.reduce((n,l) => n+l.cents*l.quantity,0);
      if (ruleset !== shop.dataset.offers || subtotal !== expectedSubtotal ||
          discount !== (code?.value.trim() ? Math.round(subtotal/10) : 0) ||
          (subtotal >= 6500 && cents !== 0) || due !== subtotal-discount+cents) throw Error('Check quote');
      confirmed = {expected_cents:due,expected_shipping:cents,expected_discount:discount};
      if (early) early.hidden = true;
      estimate.textContent = [
        discount ? 'PRIMERA10  −'+usd.format(discount/100) : '',
        'Standard shipping  '+(cents ? usd.format(cents/100) : 'Free'),
        'Total before tax  '+usd.format(due/100)
      ].filter(Boolean).join('\n');
      return true;
    } catch {
      if (revision === current) {
        estimate.textContent = '';
        statusEl.textContent = 'We couldn’t check shipping. Please try again.';
        showStatus();
      }
      return false;
    } finally {
      if (quote && revision === current) quote.disabled = busy;
    }
  };
  quote?.addEventListener('click', () => { if (!busy) void requestQuote(); });

  // Typical shipping before an address is entered. Optional: if it fails, the line stays hidden.
  const estimates = new Map<string, number>();
  const showEarly = async () => {
    if (!offers || !early || !earlyAmount) return;
    const lines = JSON.stringify(bag.map(({ id, quantity }) => ({ id, quantity })));
    const subtotal = bag.reduce((n, l) => n + l.cents * l.quantity, 0);
    const show = (cents: number) => { earlyAmount.textContent = cents ? usd.format(cents / 100) : 'Free'; early.hidden = !!confirmed; };
    if (!bag.length) { early.hidden = true; return; }
    if (subtotal >= 6500) { show(0); return; }
    const known = estimates.get(lines);
    if (known !== undefined) { show(known); return; }
    early.hidden = true;
    if (!bagEl?.hasAttribute('open')) return;
    try {
      const response = await fetch(api + pathPrefix + 'shipping', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: JSON.parse(lines), estimate: true, ruleset: shop.dataset.offers }), signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) return;
      const data = await response.json();
      if (data.estimate !== true || data.currency !== 'usd' || !Number.isSafeInteger(data.shipping_cents) || data.shipping_cents < 0) return;
      estimates.set(lines, data.shipping_cents);
      if (lines === JSON.stringify(bag.map(({ id, quantity }) => ({ id, quantity })))) show(data.shipping_cents);
    } catch { /* The exact amount still appears before payment. */ }
  };
  if (bagEl) new MutationObserver(() => { if (bagEl.hasAttribute('open')) void showEarly(); }).observe(bagEl, { attributes: true, attributeFilter: ['open'] });

  const checkoutLabel = () => {
    if (!checkoutBtn) return;
    const count = bag.reduce((n, l) => n + l.quantity, 0);
    checkoutBtn.innerHTML = `${offers && !delivery?.hidden ? 'Continue to payment' : `Checkout (${count})`} <span aria-hidden="true">→</span>`;
  };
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
    if (!busy) checkoutBtn.disabled = count === 0;
    if (delivery && offers && count === 0) delivery.hidden = true;
    countEl.textContent = `${count} item${count === 1 ? '' : 's'}`;
    subtotalEl.textContent = usd.format(subtotal / 100);
    checkoutLabel();
    void showEarly();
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
      remove.addEventListener('click', () => { if (busy) return; syncBag(); bag = bag.filter((l) => l.id !== line.id); keepBag(); render(); });
      side.append(price, remove);
      li.append(img, mid, side);
      return li;
    }));
  };

  // Apply both items or neither. Standard bag rendering invalidates any previous quote.
  if (offers && bagEl) initDuos(pieces => {
    if (busy) return 'busy';
    syncBag();
    const next = bag.map(line => ({...line}));
    for (const piece of pieces) {
      const existing = next.find(line => line.id === piece.id);
      if (existing) {
        if (existing.quantity >= MAX_QTY) return 'limit';
        existing.quantity++;
      } else {
        if (next.length >= MAX_LINES) return 'full';
        next.push({...piece});
      }
    }
    bag = next;
    keepBag();
    render();
    track('add_to_cart', pieces);
    return 'added';
  });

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
      // No size is preselected, so count the view against the first one on sale.
      const v = selected() ?? form.querySelector<HTMLInputElement>('input[name="variant"]:not(:disabled)');
      if (v) track('view_item', [{ id: v.value, quantity: 1, cents: Number(v.dataset.cents), name }]);
    }
    card?.querySelector('.view')?.addEventListener('click', () => {
      const v = selected() ?? form.querySelector<HTMLInputElement>('input[name="variant"]:not(:disabled)');
      if (v) track('view_item', [{ id: v.value, quantity: 1, cents: Number(v.dataset.cents), name }]);
    });
    const sizeError = form.querySelector<HTMLElement>('[data-size-error]');
    form.addEventListener('invalid', (event) => {
      if ((event.target as HTMLInputElement).name !== 'variant') return;
      event.preventDefault();
      if (sizeError) sizeError.textContent = 'Choose a size first.';
      form.querySelector<HTMLInputElement>('input[name="variant"]:not(:disabled)')?.focus();
    }, true);
    const updateVariant = (event?: Event) => {
      const v = selected();
      if (v && sizeError) sizeError.textContent = '';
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
      syncBag();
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
      keepBag();
      render();
      statusEl.textContent = existing && existing.quantity === MAX_QTY ? `Added. ${MAX_QTY} is the most per size.` : `Added ${name} to your bag.`;
      if (addBtn) {
        addBtn.textContent = 'Added ✓';
        addBtn.classList.add('is-added');
        window.setTimeout(() => { addBtn.textContent = 'Add to bag'; addBtn.classList.remove('is-added'); }, 1400);
      }
    });
  });

  const startedElsewhere = 'Checkout was started in another tab. If you paid there, check your email for a receipt. If not, try again here.';
  const bagChanged = 'Your bag changed in another tab. Check it, then try again.';
  const unlock = () => {
    busy = false;
    syncBag();
    for (const field of [...fields, clear]) if (field) field.disabled = false;
    if (quote) quote.disabled = !bag.length;
    checkoutBtn?.removeAttribute('aria-busy');
    if (checkoutBtn) checkoutBtn.disabled = !bag.length || !!expiresAt;
  };
  const expireLink = () => {
    if (expiresAt && linkToken && !loadResume().includes(linkToken)) {
      invalidateQuote();
      if (statusEl) statusEl.textContent = 'This checkout was replaced or paid in another tab. Check your bag and email before trying again.';
      return;
    }
    if (!expiresAt || Date.now() < expiresAt) return;
    invalidateQuote();
    if (statusEl) statusEl.textContent = 'Check your email for a receipt. If you haven’t paid, start checkout again.';
  };
  resume?.addEventListener('click', event => {
    if (syncBag() && statusEl) statusEl.textContent = bagChanged;
    else expireLink();
    if (!expiresAt) event.preventDefault();
  });
  document.addEventListener('visibilitychange', expireLink);
  checkoutBtn?.addEventListener('click', async () => {
    if (!bag.length || !statusEl || busy || expiresAt) return;
    if (offers && delivery?.hidden) {
      delivery.hidden = false;
      checkoutLabel();
      statusEl.textContent = '';
      const title = delivery.querySelector<HTMLElement>('[data-delivery-title]');
      title?.focus({ preventScroll: true });
      title?.scrollIntoView({ block: 'start' });
      return;
    }
    if (offers) {
      const problem = fields.find((field) => field && !field.checkValidity());
      if (problem) { problem.reportValidity(); return; }
    }
    if (syncBag()) { statusEl.textContent = bagChanged; showStatus(); return; }
    // Hold on to the codes this attempt began with, whatever other tabs do meanwhile.
    const tokens = loadResume();
    const opened = lastOpened();
    const openedElsewhere = () => lastOpened() !== opened || loadResume().some((token) => !tokens.includes(token));
    busy = true;
    checkoutBtn.disabled = true;
    checkoutBtn.setAttribute('aria-busy', 'true');
    if (offers) {
      // One tap: price the bag for this address, show the total, then open Stripe, which shows it again.
      const quoted = requestQuote(tokens);
      for (const field of [...fields, clear]) if (field) field.disabled = true;
      if (!await quoted) { unlock(); return; }
      if (bagMoved()) { unlock(); statusEl.textContent = bagChanged; showStatus(); return; }
    }
    // Another tab opened a payment page meanwhile and may have paid on it. Starting one here too could charge twice.
    if (openedElsewhere()) {
      unlock();
      statusEl.textContent = startedElsewhere;
      showStatus();
      return;
    }
    const body = payload(true, tokens);
    if (!body) { unlock(); return; }
    for (const field of [...fields, clear]) if (field) field.disabled = true;
    const total = estimate?.textContent ?? '';
    invalidateQuote();
    if (estimate) estimate.textContent = total;
    let changed = '';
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
        // Two tabs checked out at the same moment. Leave this page unopened so only one can be paid.
        const crossed = offers && openedElsewhere();
        if (offers) updateResume(data.resume, ...(data.closed ?? []));
        if (crossed) { changed = startedElsewhere; return; }
        if (bagMoved()) { changed = bagChanged; return; }
        saveSent({ ref: data.ref ?? null, token: data.resume ?? null, lines: bag.map(({ id, quantity }) => ({ id, quantity })) });
        // Offer a normal user-initiated navigation if the automatic one stalls.
        if (resume) {
          expiresAt = Date.now() + 35 * 60_000;
          expiryTimer = window.setTimeout(expireLink, 35 * 60_000);
          linkToken = data.resume && loadResume().includes(data.resume) ? data.resume : null;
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
      if (changed) statusEl.textContent = changed;
      showStatus();
    }
  });

  // Coming back from Stripe with the Back button restores the page from cache: re-enable checkout.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && checkoutBtn) {
      unlock();
      // Restore cross-page changes without discarding an active Stripe resume link
      // when the customer comes straight back to an unchanged bag.
      if (syncBag()) return;
      if (expiresAt) expireLink();
      else invalidateQuote();
    }
  });

  // Keep the bag in step when the shop is open in more than one tab.
  window.addEventListener('storage', (event) => {
    if (busy) return;
    if (event.key === null || event.key === STORAGE_KEY) syncBag();
    if (event.key === null || event.key === RESUME_KEY) expireLink();
  });

  if (outcomeEl) showCheckoutOutcome(outcomeEl, (sent) => {
    updateResume(null, sent.token);
    for (const { id, quantity } of sent.lines) {
      const line = bag.find((l) => l.id === id);
      if (line) line.quantity -= quantity;
    }
    bag = bag.filter((l) => l.quantity > 0);
    keepBag();
  });
  render();
}
