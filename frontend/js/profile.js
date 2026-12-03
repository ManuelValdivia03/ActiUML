import { api } from './client.js';

function setupForm(form, user) {
  const action = form.dataset.action;
  const isName = action === 'name';
  const label = isName ? 'nombre' : 'contraseña';
  const path = '/auth/profile/' + action;
  const send = form.querySelector('[data-send]');
  const codeField = form.querySelector('[data-code-field]');
  const submit = form.querySelector('[type="submit"]');
  const status = form.querySelector('.profile-status');
  const errorBox = form.querySelector('.error');
  const code = form.elements.code;
  let retryAt = 0;
  let expiresAt = 0;
  let busy = false;
  let sent = false;

  if (isName) form.elements.name.value = user.name;

  function showError(error) {
    if (error.status === 401) return location.replace('/');
    errorBox.textContent = Object.values(error.fields ?? {}).join(' ') || error.message;
  }

  function updateControls() {
    const wait = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
    const expired = sent && expiresAt <= Date.now();
    if (expired) {
      sent = false;
      status.dataset.state = 'failed';
      status.textContent = 'El código venció. Solicita uno nuevo.';
    }
    send.textContent = wait ? 'Reenviar en ' + wait + ' s' : 'Enviar código para cambiar ' + label;
    send.disabled = busy || wait > 0;
    codeField.hidden = submit.hidden = !sent;
    code.disabled = busy || !sent;
    submit.disabled = busy || !sent;
  }

  send.addEventListener('click', async () => {
    if (busy) return;
    errorBox.textContent = '';
    busy = true;
    updateControls();
    try {
      const result = await api(path + '/code', { method: 'POST', userId: user.id });
      retryAt = Date.now() + result.retryAfter * 1000;
      expiresAt = Date.now() + result.expiresIn * 1000;
      sent = ['sending', 'sent'].includes(result.delivery) && result.expiresIn > 0 && result.attemptsLeft > 0;
      status.dataset.state = sent ? 'sent' : 'failed';
      status.textContent = sent
        ? 'Ingresa el código enviado a ' + result.email + '.'
        : 'No hay un código activo. Solicita otro cuando el botón esté disponible.';
      code.value = '';
    } catch (error) { showError(error); }
    finally {
      busy = false;
      updateControls();
      if (sent) code.focus();
    }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !sent) return;
    const body = Object.fromEntries(new FormData(form));
    errorBox.textContent = '';
    busy = true;
    updateControls();
    try {
      const result = await api(path + '/confirm', { method: 'POST', body, userId: user.id });
      form.reset();
      if (isName) form.elements.name.value = result.user.name;
      sent = false;
      status.dataset.state = 'saved';
      status.textContent = isName ? 'Nombre actualizado.' : 'Contraseña actualizada. Se cerraron las otras sesiones.';
    } catch (error) {
      showError(error);
      if (error.status === 429) sent = false;
    } finally {
      busy = false;
      updateControls();
    }
  });

  code.addEventListener('input', () => {
    code.value = code.value.replace(/\D/g, '');
    errorBox.textContent = '';
  });
  setInterval(updateControls, 1000);
}

try {
  const { user } = await api('/auth/me');
  document.querySelector('#profile-email').textContent = user.email;
  for (const form of document.querySelectorAll('[data-action]')) setupForm(form, user);
  document.querySelector('#profile-forms').hidden = false;
} catch (error) {
  if (error.status === 401) location.replace('/');
  else document.querySelector('#profile-error').textContent = error.message;
}
