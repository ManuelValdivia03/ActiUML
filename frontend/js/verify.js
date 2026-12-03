import { api } from './client.js';

const form = document.querySelector('#code-form');
const code = form.elements.code;
const confirm = document.querySelector('#confirm-code');
const resend = document.querySelector('#resend-code');
const recipient = document.querySelector('#verification-recipient');
const status = document.querySelector('#verification-status');
const errorBox = document.querySelector('#auth-error');
const codeError = document.querySelector('#code-error');
let retryAt = 0;
let expiresAt = 0;
let delivery;
let attemptsLeft;
let busy = false;
let expiryAnnounced = false;
let poll;

function setStatus(state, text) {
  status.dataset.state = state;
  status.textContent = text;
}

function updateControls() {
  const now = Date.now();
  const wait = Math.max(0, Math.ceil((retryAt - now) / 1000));
  const canConfirm = Boolean(attemptsLeft) && expiresAt > now && ['sent', 'sending'].includes(delivery);
  code.disabled = confirm.disabled = busy || !canConfirm;
  resend.disabled = busy || !delivery || wait > 0;
  resend.textContent = wait ? 'Reenviar en ' + wait + ' s' : 'Reenviar código';
  if (expiresAt && expiresAt <= now && !expiryAnnounced && ['sent', 'sending'].includes(delivery)) {
    expiryAnnounced = true;
    setStatus('expired', 'El código venció. Solicita uno nuevo.');
  }
}

function render(info) {
  clearTimeout(poll);
  delivery = info.delivery;
  attemptsLeft = info.attemptsLeft;
  expiresAt = info.expiresIn ? Date.now() + info.expiresIn * 1000 : 0;
  retryAt = Date.now() + info.retryAfter * 1000;
  expiryAnnounced = false;
  const email = document.createElement('strong');
  email.textContent = info.email;
  recipient.replaceChildren('Correo de la cuenta: ', email);
  if (delivery === 'failed') {
    setStatus('failed', 'No pudimos enviar el correo. Intenta reenviar el código cuando esté disponible.');
  } else if (delivery === 'idle' || !info.expiresIn || !attemptsLeft) {
    setStatus('expired', 'Solicita un código nuevo para confirmar tu correo.');
  } else if (delivery === 'sending') {
    setStatus('sending', 'Estamos enviando el código. Espera un momento.');
    poll = setTimeout(refresh, 2500);
  } else {
    setStatus('sent', 'Te enviamos un código. Revisa tu bandeja de entrada o el correo no deseado.');
  }
  updateControls();
}

function clearError() {
  errorBox.textContent = codeError.textContent = '';
  code.removeAttribute('aria-invalid');
}

function showError(error) {
  if (error.status === 401) {
    location.replace('/');
    return;
  }
  errorBox.textContent = error.message;
  if (error.fields?.code) {
    codeError.textContent = error.fields.code;
    code.setAttribute('aria-invalid', 'true');
  }
}

async function refresh() {
  try { render(await api('/auth/verification')); }
  catch (error) {
    showError(error);
    if (!delivery && error.status !== 401) {
      setStatus('failed', 'No se pudo consultar el estado. Recarga la página para volver a intentarlo.');
    }
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || confirm.disabled) return;
  const value = code.value;
  busy = true;
  clearError();
  updateControls();
  try {
    await api('/auth/verification/confirm', { method: 'POST', body: { code: value } });
    location.replace('/dashboard');
  } catch (error) {
    showError(error);
    if (error.status === 429 || (error.status === 400 && !error.fields)) await refresh();
  } finally {
    busy = false;
    updateControls();
    if (code.hasAttribute('aria-invalid')) code.select();
  }
});

resend.addEventListener('click', async () => {
  if (busy || resend.disabled) return;
  busy = true;
  clearError();
  updateControls();
  try {
    render(await api('/auth/verification/resend', { method: 'POST' }));
    code.value = '';
  } catch (error) { showError(error); }
  finally { busy = false; updateControls(); }
});

code.addEventListener('input', () => {
  code.value = code.value.replace(/\D/g, '');
  clearError();
});
setInterval(updateControls, 1000);
await refresh();
if (!code.disabled) code.focus();
