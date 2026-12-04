// Merch shop client. Renders only when the page is built with PUBLIC_MERCH_LIVE=true (live Worker)
// or PUBLIC_MERCH_TEST_PREVIEW=true (test Worker). Prices are display-only: the Worker owns the catalog.
export {};
const shop = document.querySelector<HTMLElement>('[data-shop]');
const form = shop?.querySelector<HTMLFormElement>('[data-shop-form]');
const status = shop?.querySelector<HTMLElement>('[data-shop-status]');
const outcome = shop?.querySelector<HTMLElement>('[data-shop-outcome]');
const quoteButton = shop?.querySelector<HTMLButtonElement>('[data-quote]');
const checkoutButton = form?.querySelector<HTMLButtonElement>('button[type="submit"]');

const api = shop?.dataset.api ?? '';
const pathPrefix = shop?.dataset.pathPrefix ?? '';
const isLive = shop?.dataset.mode === 'live';
const label = isLive ? '' : 'test ';
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

// Stripe returns shoppers to /merch/?checkout=success or ?checkout=cancelled.
function showCheckoutOutcome() {
  if (!outcome) return;
  const params = new URLSearchParams(window.location.search);
  const result = params.get('checkout');
  const messages: Record<string, string> = {
    success: isLive
      ? 'Thank you, your order is in. Stripe will email your receipt.'
      : 'Test payment complete. No real order was placed.',
    cancelled: `${isLive ? "Checkout" : "Test checkout"} was cancelled and you were not charged.`,
  };
  const message = result ? messages[result] : undefined;
  if (!message) return;
  outcome.textContent = message;
  outcome.hidden = false;
  outcome.focus({ preventScroll: false });
  params.delete('checkout');
  const query = params.toString();
  history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
}

async function errorMessage(response: Response): Promise<string> {
  if (response.status === 429) return 'Too many tries in a short time. Please wait a minute and try again.';
  if (response.status === 400) {
    try {
      const data = await response.json();
      if (data?.error === 'Invalid cart') return 'Please check your sizes and quantities (up to 5 of each).';
      if (typeof data?.error === 'string' && data.error.includes('ZIP')) return 'Please enter a valid US state and ZIP code.';
    } catch { /* fall through */ }
  }
  return `The ${label}shop is temporarily unavailable. Please try again.`;
}

if (shop && form && status && quoteButton && checkoutButton && /^https:\/\//.test(api)) {
  showCheckoutOutcome();
  const shopForm = form;
  const statusMessage = status;
  const quote = quoteButton;
  const checkout = checkoutButton;
  const input = (name: string) => shopForm.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;

  async function run(action: 'shipping' | 'checkout') {
    if (!shopForm.reportValidity()) return;
    const items: { id: string; quantity: number }[] = [];
    for (const name of ['tee', 'hoodie']) {
      const id = input(name).value;
      if (id) items.push({ id, quantity: Number(input(`${name}Qty`).value) });
    }
    const stickerQuantity = Number(input('stickerQty').value);
    if (stickerQuantity) items.push({ id: 'sticker-3', quantity: stickerQuantity });
    if (!items.length) {
      statusMessage.textContent = 'Choose at least one item first.';
      return;
    }
    quote.disabled = true;
    checkout.disabled = true;
    statusMessage.textContent = action === 'shipping' ? `Checking ${label}shipping…` : `Opening ${label}checkout…`;
    let leaving = false;
    try {
      const response = await fetch(`${api}${pathPrefix}${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, destination: { state: input('state').value, zip: input('zip').value } }),
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) {
        statusMessage.textContent = await errorMessage(response);
        return;
      }
      const data = await response.json();
      if (action === 'shipping') {
        if (!Number.isInteger(data.shipping_cents) || data.shipping_cents < 0 || data.currency !== 'usd') throw new Error('Invalid quote');
        statusMessage.textContent = `Estimated ${label}shipping: ${usd.format(data.shipping_cents / 100)}. ${isLive ? 'Sales tax' : 'Test tax'} is calculated at checkout.`;
      } else {
        const url = new URL(data.url);
        if (url.protocol !== 'https:' || url.hostname !== 'checkout.stripe.com') throw new Error('Invalid checkout');
        leaving = true;
        window.location.assign(url.href);
      }
    } catch {
      statusMessage.textContent = `The ${label}shop is temporarily unavailable. Please try again.`;
    } finally {
      // Keep buttons disabled while the browser navigates to Stripe, to prevent a second session.
      if (!leaving) {
        quote.disabled = false;
        checkout.disabled = false;
      }
    }
  }

  quote.addEventListener('click', () => { void run('shipping'); });
  shopForm.addEventListener('submit', (event) => { event.preventDefault(); void run('checkout'); });
  shopForm.addEventListener('input', () => { statusMessage.textContent = ''; });
  shopForm.addEventListener('change', () => { statusMessage.textContent = ''; });
  // Re-enable buttons if the shopper comes back from Stripe with the browser's Back button.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) { quote.disabled = false; checkout.disabled = false; statusMessage.textContent = ''; }
  });
}
