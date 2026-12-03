import { api } from './client.js';

const form = document.querySelector('#auth-form');
const message = document.querySelector('#auth-error');
const submit = form.querySelector('[type="submit"]');

api('/auth/me').then(() => location.replace('/dashboard')).catch(() => {});

for (const button of form.querySelectorAll('[data-visibility]')) {
  button.addEventListener('click', () => {
    const input = form.elements[button.dataset.visibility];
    const showing = input.type === 'password';
    input.type = showing ? 'text' : 'password';
    button.setAttribute('aria-pressed', showing);
    button.textContent = showing ? 'Ocultar' : 'Mostrar';
  });
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  submit.disabled = true;
  message.textContent = '';
  for (const field of form.querySelectorAll('[data-error]')) {
    field.textContent = '';
    form.elements[field.dataset.error].removeAttribute('aria-invalid');
  }
  try {
    await api('/auth/' + form.dataset.mode, { method: 'POST', body: Object.fromEntries(new FormData(form)) });
    location.replace('/dashboard');
  } catch (error) {
    message.textContent = error.message;
    let first;
    for (const field of form.querySelectorAll('[data-error]')) {
      const text = error.fields?.[field.dataset.error];
      if (!text) continue;
      field.textContent = text;
      const input = form.elements[field.dataset.error];
      input.setAttribute('aria-invalid', 'true');
      first ??= input;
    }
    first?.focus();
  } finally {
    submit.disabled = false;
  }
});
