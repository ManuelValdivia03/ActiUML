import { api, diagramPath } from './client.js';
import { listDrafts, listDocumentDrafts, deleteDraft } from './drafts.js';
import { previewDiagram } from './editor/renderer.js';

const $ = selector => document.querySelector(selector);
const search = $('#search');
const cards = $('#cards');
const empty = $('#empty');
const count = $('#count');
const errorBox = $('#dashboard-error');
const dialog = $('#diagram-dialog');
const logoutDialog = $('#logout-dialog');
const form = $('#diagram-form');
const title = form.elements.title;
const titleLabel = $('#title-label');
const confirmButton = $('#confirm-dialog');
const logoutButton = $('#logout');
const date = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
let user;
let editing;
let mode;
let busy = false;
let loadNumber = 0;
let searchTimer;

function showError(error) {
  if (error.status === 401) location.replace('/');
  else errorBox.textContent = error.message;
}

function buildCard(diagram) {
  const card = document.createElement('article');
  card.className = 'card';
  const target = '/editor?id=' + encodeURIComponent(diagram.id);
  const preview = document.createElement('a');
  preview.className = 'preview';
  preview.href = target;
  preview.setAttribute('aria-label', 'Abrir ' + diagram.title);
  if (diagram.content.nodes.length || diagram.content.partitions.length) {
    preview.append(previewDiagram(diagram.content));
  } else {
    const icon = document.createElement('span');
    icon.className = 'empty-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '◇';
    preview.append(icon);
  }
  const body = document.createElement('div');
  body.className = 'card-body';
  const heading = document.createElement('h2');
  heading.textContent = diagram.title;
  const modified = document.createElement('time');
  modified.dateTime = diagram.updatedAt;
  modified.textContent = 'Editado ' + date.format(new Date(diagram.updatedAt));
  const actions = document.createElement('div');
  actions.className = 'card-actions';
  const open = document.createElement('a');
  open.className = 'button';
  open.href = target;
  open.textContent = 'Abrir';
  const menu = document.createElement('details');
  menu.className = 'card-menu';
  const summary = document.createElement('summary');
  summary.setAttribute('aria-label', 'Opciones de ' + diagram.title);
  summary.textContent = '⋯';
  const options = document.createElement('div');
  for (const [action, label] of [['rename', 'Renombrar'], ['delete', 'Eliminar']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', () => {
      menu.open = false;
      openDialog(action, diagram);
    });
    options.append(button);
  }
  menu.append(summary, options);
  actions.append(open, menu);
  body.append(heading, modified, actions);
  card.append(preview, body);
  return card;
}

async function load() {
  const request = ++loadNumber;
  const query = search.value.trim();
  errorBox.textContent = '';
  try {
    const result = await api('/diagrams?q=' + encodeURIComponent(query));
    if (request !== loadNumber) return;
    const items = result.diagrams;
    cards.replaceChildren(...items.map(buildCard));
    empty.hidden = items.length > 0;
    count.textContent = items.length === 1 ? '1 diagrama' : items.length + ' diagramas';
    $('#empty-title').textContent = query ? 'Sin resultados' : 'Todavía no hay diagramas';
    $('#empty-text').textContent = query ? 'Prueba con otro título.' : 'Crea un diagrama para empezar a dibujar.';
  } catch (error) {
    if (request !== loadNumber) return;
    showError(error);
    if (!cards.children.length) empty.hidden = true;
  }
}

function openDialog(nextMode, diagram) {
  mode = nextMode;
  editing = diagram;
  const deleting = mode === 'delete';
  $('#dialog-title').textContent = { new: 'Nuevo diagrama', rename: 'Renombrar diagrama', delete: 'Eliminar diagrama' }[mode];
  $('#dialog-description').textContent = deleting ? 'Se eliminará «' + diagram.title + '» de tu cuenta.' : '';
  $('#dialog-error').textContent = '';
  titleLabel.hidden = deleting;
  title.disabled = deleting;
  title.value = diagram?.title ?? '';
  confirmButton.textContent = deleting ? 'Eliminar' : 'Guardar';
  confirmButton.className = deleting ? 'danger' : 'primary';
  dialog.showModal();
  (deleting ? $('#cancel-dialog') : title).focus();
}

$('#cancel-dialog').addEventListener('click', () => dialog.close());
dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
$('#new-diagram').addEventListener('click', () => openDialog('new'));
search.addEventListener('input', () => {
  ++loadNumber;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(load, 200);
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  busy = confirmButton.disabled = $('#cancel-dialog').disabled = true;
  $('#dialog-error').textContent = '';
  try {
    if (mode === 'new') {
      const diagram = await api('/diagrams', { method: 'POST', body: { title: title.value }, userId: user.id });
      location.href = '/editor?id=' + encodeURIComponent(diagram.id);
      return;
    }
    const path = diagramPath(editing.id);
    if (mode === 'rename') {
      await api(path, { method: 'PATCH', body: { title: title.value, version: editing.version }, userId: user.id });
    } else {
      await api(path, { method: 'DELETE', userId: user.id });
      for (const draft of await listDocumentDrafts(user.id, editing.id).catch(() => [])) {
        await deleteDraft(draft).catch(() => {});
      }
    }
    dialog.close();
    await load();
  } catch (error) {
    $('#dialog-error').textContent = error.message;
    if (error.status === 409) {
      try {
        editing = await api(diagramPath(editing.id));
        await load();
      } catch (refreshError) { showError(refreshError); }
    }
    if (error.status === 401) location.replace('/');
  } finally {
    busy = confirmButton.disabled = $('#cancel-dialog').disabled = false;
  }
});

async function signOut() {
  await api('/auth/logout', { method: 'POST', userId: user.id });
  location.replace('/');
}

logoutButton.addEventListener('click', async () => {
  logoutButton.disabled = true;
  try {
    if ((await listDrafts(user.id).catch(() => [])).length) {
      logoutDialog.returnValue = '';
      logoutDialog.showModal();
      return;
    }
    await signOut();
  } catch (error) { showError(error); }
  finally { logoutButton.disabled = false; }
});
logoutDialog.addEventListener('close', async () => {
  if (logoutDialog.returnValue !== 'discard') return;
  try {
    for (const draft of await listDrafts(user.id)) await deleteDraft(draft);
    await signOut();
  } catch (error) { showError(error); }
});

try {
  ({ user } = await api('/auth/me'));
  $('#account-name').textContent = user.name;
  $('#new-diagram').disabled = search.disabled = false;
  await load();
} catch (error) { showError(error); }
