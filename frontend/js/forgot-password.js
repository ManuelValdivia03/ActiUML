import { api } from './client.js';

const request = document.querySelector('#request-code');
const reset = document.querySelector('#reset-password');
const actions = document.querySelector('#reset-actions');
const resend = document.querySelector('#resend-code');
const changeEmail = document.querySelector('#change-email');
const help = document.querySelector('#recovery-help');
const errorBox = document.querySelector('#auth-error');
const path = '/auth/password-reset';
let email;
let retryAt = 0;
let busy = false;

function showError(error) {
  errorBox.textContent = Object.values(error.fields ?? {}).join(' ') || error.message;
}

function updateControls() {
  const wait = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
  resend.textContent = wait ? 'Reenviar en ' + wait + ' s' : 'Reenviar código';
  resend.disabled = busy || wait > 0;
  request.querySelector('button').disabled = busy;
  reset.querySelector('button').disabled = busy;
  changeEmail.disabled = busy;
}

function showReset(data, focus = true) {
  email = data.email;
  retryAt = Date.now() + data.retryAfter * 1000;
  request.hidden = true;
  reset.hidden = actions.hidden = false;
  help.textContent = 'Si hay una cuenta asociada a ' + email + ', te llegará un código. Revisa también el correo no deseado.';
  if (focus) reset.elements.code.focus();
}

async function requestCode(value) {
  busy = true;
  errorBox.textContent = '';
  updateControls();
  try {
    showReset(await api(path + '/request', { method: 'POST', body: { email: value } }));
  } catch (error) { showError(error); }
  finally { busy = false; updateControls(); }
}

request.addEventListener('submit', event => {
  event.preventDefault();
  if (!busy) requestCode(request.elements.email.value);
});

resend.addEventListener('click', () => {
  if (!busy && !resend.disabled) requestCode(email);
});

changeEmail.addEventListener('click', () => {
  reset.reset();
  reset.hidden = actions.hidden = true;
  request.hidden = false;
  errorBox.textContent = '';
  help.textContent = 'Ingresa el correo asociado a tu cuenta.';
  request.elements.email.value = email;
  request.elements.email.focus();
});

reset.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  busy = true;
  errorBox.textContent = '';
  updateControls();
  try {
    const body = { ...Object.fromEntries(new FormData(reset)), email };
    await api(path + '/confirm', { method: 'POST', body });
    reset.reset();
    reset.hidden = actions.hidden = true;
    const title = document.querySelector('#recovery-title');
    title.textContent = 'Contraseña restablecida';
    title.tabIndex = -1;
    title.focus();
    help.textContent = 'Ya puedes iniciar sesión con tu nueva contraseña.';
  } catch (error) { showError(error); }
  finally { busy = false; updateControls(); }
});

reset.elements.code.addEventListener('input', () => {
  reset.elements.code.value = reset.elements.code.value.replace(/\D/g, '');
});
setInterval(updateControls, 1000);
try {
  const saved = await api(path);
  if (saved.email && !busy) showReset(saved, false);
} catch (error) { showError(error); }
updateControls();
