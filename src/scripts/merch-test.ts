// This prototype is rendered only in explicitly enabled test builds.
export {};
const shop = document.querySelector<HTMLElement>('[data-test-shop]');
const form = shop?.querySelector<HTMLFormElement>('[data-shop-form]');
const status = shop?.querySelector<HTMLElement>('[data-shop-status]');
const quoteButton = shop?.querySelector<HTMLButtonElement>('[data-quote]');
const checkoutButton = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
const testApi = 'https://santo-desmadre-checkout-test.omar-seogears.workers.dev';

if (form && status && quoteButton && checkoutButton) {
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
    statusMessage.textContent = action === 'shipping' ? 'Checking test shipping…' : 'Opening test checkout…';
    try {
      const response = await fetch(`${testApi}/api/test-${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, destination: { state: input('state').value, zip: input('zip').value } }),
        signal: AbortSignal.timeout(20000),
      });
      if (!response.ok) throw new Error('Request failed');
      const data = await response.json();
      if (action === 'shipping') {
        if (!Number.isInteger(data.shipping_cents) || data.shipping_cents < 0 || data.currency !== 'usd') throw new Error('Invalid quote');
        statusMessage.textContent = `Estimated test shipping: ${new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(data.shipping_cents / 100)}. Test tax is calculated at checkout.`;
      } else {
        const url = new URL(data.url);
        if (url.protocol !== 'https:' || url.hostname !== 'checkout.stripe.com') throw new Error('Invalid checkout');
        window.location.assign(url.href);
      }
    } catch {
      statusMessage.textContent = 'The test shop is temporarily unavailable. Please try again.';
    } finally {
      quote.disabled = false;
      checkout.disabled = false;
    }
  }

  quote.addEventListener('click', () => { void run('shipping'); });
  shopForm.addEventListener('submit', (event) => { event.preventDefault(); void run('checkout'); });
  shopForm.addEventListener('input', () => { statusMessage.textContent = ''; });
  shopForm.addEventListener('change', () => { statusMessage.textContent = ''; });
}
