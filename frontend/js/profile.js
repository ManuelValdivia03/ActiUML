import { api } from './client.js';

function showError(error, box) {
  if (error.status === 401) return location.replace('/');
  box.textContent = Object.values(error.fields ?? {}).join(' ') || error.message;
}

function setupNameForm(form, user) {
  const name = form.elements.name;
  const submit = form.querySelector('[type="submit"]');
  const status = form.querySelector('.profile-status');
  const errorBox = form.querySelector('.error');
  name.value = user.name;

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = name.readOnly = true;
    status.textContent = errorBox.textContent = '';
    try {
      const result = await api('/auth/profile/name', {
        method: 'PATCH', body: { name: name.value }, userId: user.id
      });
      name.value = result.user.name;
      status.dataset.state = 'saved';
      status.textContent = 'Nombre actualizado.';
    } catch (error) { showError(error, errorBox); }
    finally { submit.disabled = name.readOnly = false; }
  });
}

function setupPasswordForm(form, user) {
  const path = '/auth/profile/password';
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

  function updateControls() {
    const wait = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
    const expired = sent && expiresAt <= Date.now();
    if (expired) {
      sent = false;
      status.dataset.state = 'failed';
      status.textContent = 'El código venció. Solicita uno nuevo.';
    }
    send.textContent = wait ? 'Reenviar en ' + wait + ' s' : 'Enviar código para cambiar contraseña';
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
    } catch (error) { showError(error, errorBox); }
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
      await api(path + '/confirm', { method: 'POST', body, userId: user.id });
      form.reset();
      sent = false;
      status.dataset.state = 'saved';
      status.textContent = 'Contraseña actualizada. Se cerraron las otras sesiones.';
    } catch (error) {
      showError(error, errorBox);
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
  setupNameForm(document.querySelector('[data-action="name"]'), user);
  setupPasswordForm(document.querySelector('[data-action="password"]'), user);
  document.querySelector('#profile-forms').hidden = false;
} catch (error) {
  if (error.status === 401) location.replace('/');
  else document.querySelector('#profile-error').textContent = error.message;
}
