import { startRegistration, startAuthentication } from '@simplewebauthn/browser';
const $ = (id) => document.getElementById(id);
const go = $('go'),
  other = $('other'),
  msg = $('message'),
  ref = $('ref');
let current;
async function post(path, data) {
  const r = await fetch('/auth/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    redirect: 'error',
    body: JSON.stringify(data),
  });
  const res = await r.json();
  if (!r.ok)
    throw Error(
      res.closed
        ? 'Setup has closed. Ask the owner to reopen it.'
        : r.status === 429
          ? 'Wait one minute, then reload this page.'
          : 'Verification failed. Reload the page and try your saved passkey.',
    );
  return res;
}
async function prepare(kind, text) {
  go.hidden = other.hidden = true;
  try {
    current = await post('options', { kind });
    go.textContent = current.create
      ? 'Create passkey'
      : current.open
        ? 'Verify passkey'
        : 'Sign in with passkey';
    msg.textContent =
      text ||
      (current.create
        ? 'Create a passkey on this device, then verify it to get a pairing reference. No orders are connected.'
        : 'Use your device’s saved passkey to access the private dashboard.');
    go.hidden = false;
    go.disabled = false;
    other.hidden = !current.create;
  } catch (e) {
    msg.textContent = e.message;
  }
}
other.onclick = () => prepare('login', 'Select your Santo Desmadre passkey to verify it.');
go.onclick = async () => {
  go.disabled = true;
  other.hidden = true;
  try {
    const optionsJSON = current.opts;
    const result = current.create
      ? await startRegistration({ optionsJSON })
      : await startAuthentication({ optionsJSON });
    const r = await post('verify', result);
    if (r.created)
      return prepare(
        'login',
        'Passkey saved. Tap Verify passkey and select the same passkey to prove it works.',
      );
    if (r.reference) {
      go.hidden = true;
      ref.textContent = r.reference.match(/.{4}/g).join('-');
      ref.hidden = false;
      msg.textContent =
        'Passkey verified. Send this public pairing reference in the original chat to finish setup. It cannot sign anyone in.';
    } else if (r.ok) location.replace('/ops/');
  } catch (e) {
    await prepare(
      current.create ? 'create' : 'login',
      e.name === 'NotAllowedError'
        ? 'The prompt closed or expired. Try again in Safari or Chrome.'
        : 'Could not verify. If you already saved the passkey, choose the existing passkey option or reload and retry.',
    );
  }
};
if (!window.PublicKeyCredential)
  msg.textContent = 'Open this page in Safari or Chrome on a device with passkeys enabled.';
else prepare(document.body.dataset.mode === 'pair' ? 'create' : 'login');
