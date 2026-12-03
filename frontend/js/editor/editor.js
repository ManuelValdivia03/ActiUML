import { api, diagramPath } from '../client.js';
import { listDocumentDrafts } from '../drafts.js';
import { connectionError, edgeTypes, elements, labeled, partitionAt, removeElement, warnings } from './model.js';
import { renderDiagram } from './renderer.js';
import { History } from './history.js';
import { attachDrag, clamp, coordinate, snap, svgPoint } from './interactions.js';
import { renderProperties } from './properties.js';
import { Persistence } from './persistence.js';
import { exportDiagram } from './export.js';

const $ = selector => document.querySelector(selector);
const canvas = $('#canvas');
const scene = $('#scene');
const workspace = $('#workspace');
const hint = $('#hint');
const pageError = $('#page-error');
const saveButton = $('#save');
const conflictDialog = $('#conflict-dialog');
const textDialog = $('#text-dialog');
const textForm = $('#text-form');
const id = new URLSearchParams(location.search).get('id');
const history = new History();
let diagram;
let user;
let model;
let persistence;
let selection;
let source;
let mode = 'select';
let insertType;
let textSelection;
let resolving = false;

function notice(message, conflict = false) {
  $('#notice-text').textContent = message;
  $('#resolve-conflict').hidden = !conflict && !persistence?.blocked;
  $('#notice').hidden = false;
}

function showState(state, message) {
  const status = $('#save-state');
  if (state !== 'backup') {
    status.dataset.state = state;
    status.textContent = {
      saved: 'Guardado', pending: 'Cambios pendientes', saving: 'Guardando…',
      offline: 'Sin conexión', conflict: 'Conflicto', error: 'Error de guardado'
    }[state];
  }
  $('#connection-status').textContent = navigator.onLine && state !== 'offline' ? 'En línea' : 'Sin conexión';
  saveButton.disabled = resolving || state === 'saving';
  if (state === 'offline') notice(message ?? 'Los cambios pendientes se respaldan en este navegador hasta que vuelva la conexión.');
  else if (message) notice(message, state === 'conflict');
  else if (state === 'saved') $('#notice').hidden = true;
}

function targetOf(target) {
  const element = target.closest?.('[data-collection]');
  if (!element) return null;
  const { collection, id, resize, waypoint } = element.dataset;
  return { collection, id, resize: Boolean(resize), waypoint: waypoint === undefined ? undefined : Number(waypoint) };
}

function selectedItem() {
  return selection && model[selection.collection].find(item => item.id === selection.id);
}

function paint(draft = model) {
  const active = canvas.contains(document.activeElement) ? targetOf(document.activeElement) : null;
  const { x, y, zoom } = draft.viewport;
  const rendered = renderDiagram(draft, { selected: selection, source, interactive: true });
  scene.setAttribute('transform', `translate(${x} ${y}) scale(${zoom})`);
  scene.replaceChildren(rendered.defs, rendered.content, rendered.decorations);
  if (active) scene.querySelector(`g[data-id="${CSS.escape(active.id)}"]`)?.focus({ preventScroll: true });
  $('#editor-grid').setAttribute('patternTransform', `translate(${x} ${y}) scale(${zoom})`);
  $('#grid-plane').setAttribute('visibility', draft.settings.grid ? 'visible' : 'hidden');
  $('#grid').setAttribute('aria-pressed', draft.settings.grid);
  $('#snap').setAttribute('aria-pressed', draft.settings.snapToGrid);
  $('#undo').disabled = history.past.length === 0;
  $('#redo').disabled = history.future.length === 0;
  $('#empty-canvas').hidden = Boolean(draft.nodes.length || draft.partitions.length);
  $('#zoom-reset').textContent = $('#zoom-status').textContent = Math.round(zoom * 100) + '%';
}

function properties() {
  $('#property-empty').hidden = Boolean(selection);
  renderProperties($('#property-fields'), model, selection, {
    notice,
    remove: deleteSelection,
    change(update, refresh) {
      change(draft => update(draft, draft[selection.collection].find(item => item.id === selection.id)), refresh);
    }
  });
}

function updateWarnings() {
  const messages = warnings(model);
  const list = messages.length ? messages : ['Sin advertencias detectadas.'];
  $('#warning-count').textContent = String(messages.length);
  $('#footer-warnings').textContent = messages.length + (messages.length === 1 ? ' advertencia' : ' advertencias');
  $('#warnings').replaceChildren(...list.map(message => {
    const item = document.createElement('li');
    item.textContent = message;
    return item;
  }));
}

function commit(draft, refresh = true, record = true) {
  if (JSON.stringify(draft) === JSON.stringify(model)) {
    paint();
    if (refresh) properties();
    return;
  }
  if (record) history.record(model, draft);
  model = draft;
  if (!selectedItem()) selection = null;
  if (source && !model.nodes.some(node => node.id === source)) source = null;
  paint();
  if (refresh || !selection) properties();
  updateWarnings();
  persistence.change();
}

function change(update, refresh = true, record = true) {
  const draft = structuredClone(model);
  update(draft);
  commit(draft, refresh, record);
}

function select(target, repaint = true) {
  selection = target && { collection: target.collection, id: target.id };
  if (repaint) {
    paint();
    properties();
  }
}

function setMode(next, type) {
  mode = next;
  insertType = type;
  source = null;
  canvas.dataset.mode = mode;
  for (const button of document.querySelectorAll('[data-mode], [data-insert]')) {
    if (button === canvas) continue;
    button.setAttribute('aria-pressed', button.dataset.mode === mode || (mode === 'insert' && button.dataset.insert === insertType));
  }
  const label = elements[insertType]?.[0] ?? (insertType === 'vertical' ? 'Carril vertical' : 'Carril horizontal');
  hint.textContent = mode === 'insert' ? 'Coloca ' + label.toLowerCase() + ' en el lienzo.'
    : mode === 'pan' ? 'Arrastra el lienzo para desplazarlo.'
    : edgeTypes[mode] ? 'Selecciona el nodo de origen y después el destino.'
    : 'Selecciona un elemento o añádelo desde el panel.';
  paint();
}

function insert(point) {
  const definition = elements[insertType];
  const collection = definition ? 'nodes' : 'partitions';
  const limit = definition ? 500 : 100;
  if (model[collection].length >= limit) return notice('Se alcanzó el límite de elementos para esta categoría.');
  const [label, width, height] = definition ?? (insertType === 'vertical' ? ['Carril', 224, 480] : ['Carril', 480, 176]);
  const item = {
    id: crypto.randomUUID(),
    x: snap(model, point.x - width / 2), y: snap(model, point.y - (definition ? height / 2 : 16)), width, height
  };
  const type = insertType;
  selection = { collection, id: item.id };
  change(draft => {
    if (definition) {
      Object.assign(item, { type, text: labeled.includes(type) ? label : '', partitionId: partitionAt(draft, item) });
    } else {
      Object.assign(item, { name: label + ' ' + (draft.partitions.length + 1), orientation: type });
    }
    draft[collection].push(item);
    if (!definition) {
      for (const node of draft.nodes) node.partitionId = partitionAt(draft, node);
    }
  });
  setMode('select');
}

function connect(targetId) {
  if (!source) {
    const node = model.nodes.find(item => item.id === targetId);
    if (['activityFinal', 'flowFinal'].includes(node.type)) return notice('El nodo final no admite salidas.');
    source = targetId;
    hint.textContent = 'Selecciona el nodo de destino.';
    paint();
    return;
  }
  if (model.edges.length >= 1000) return notice('Se alcanzó el límite de 1000 conexiones.');
  const error = connectionError(model.nodes.find(item => item.id === source), model.nodes.find(item => item.id === targetId));
  if (error) return notice(error);
  const edge = {
    id: crypto.randomUUID(), type: mode, sourceId: source, targetId,
    sourcePort: 'auto', targetPort: 'auto', guard: '', waypoints: []
  };
  selection = { collection: 'edges', id: edge.id };
  change(draft => draft.edges.push(edge));
  setMode('select');
}

function deleteSelection() {
  if (!selection) return;
  const { id, collection } = selection;
  selection = null;
  change(draft => removeElement(draft, collection, id));
}

function zoomBy(factor, point = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 }) {
  change(draft => {
    const view = draft.viewport;
    const next = clamp(view.zoom * factor, .25, 3);
    view.x = coordinate(point.x - (point.x - view.x) * next / view.zoom);
    view.y = coordinate(point.y - (point.y - view.y) * next / view.zoom);
    view.zoom = next;
  }, false, false);
}

function restoreHistory(draft) {
  if (!draft) return;
  draft.viewport = structuredClone(model.viewport);
  commit(draft, true, false);
  paint();
}

function editText(target) {
  if (!target) return;
  const item = model[target.collection].find(item => item.id === target.id);
  const key = { partitions: 'name', edges: 'guard', nodes: 'text' }[target.collection];
  if (key === 'text' && !labeled.includes(item.type)) return;
  textSelection = { ...target, key };
  textForm.elements.text.maxLength = { name: 100, guard: 120, text: 200 }[key];
  textForm.elements.text.value = item[key];
  textDialog.showModal();
  textForm.elements.text.select();
}

function togglePanel(id) {
  const panel = $('#' + id);
  panel.hidden = !panel.hidden;
  $('#toggle-' + id).setAttribute('aria-expanded', !panel.hidden);
}

function bind() {
  for (const [type, [label, , , glyph]] of Object.entries(elements)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.insert = type;
    button.setAttribute('aria-pressed', 'false');
    const icon = document.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = glyph;
    button.append(icon, document.createTextNode(label));
    $('#node-tools').append(button);
  }
  for (const button of document.querySelectorAll('button[data-mode], button[data-insert]')) {
    button.addEventListener('click', () => {
      if (button.dataset.insert) {
        setMode('insert', button.dataset.insert);
        canvas.focus();
      } else setMode(button.dataset.mode);
    });
  }
  for (const panel of ['palette', 'properties']) {
    $('#toggle-' + panel).addEventListener('click', () => togglePanel(panel));
  }
  $('#grid').addEventListener('click', () => change(draft => { draft.settings.grid = !draft.settings.grid; }, false));
  $('#snap').addEventListener('click', () => change(draft => { draft.settings.snapToGrid = !draft.settings.snapToGrid; }, false));
  $('#zoom-out').addEventListener('click', () => zoomBy(1 / 1.2));
  $('#zoom-in').addEventListener('click', () => zoomBy(1.2));
  $('#zoom-reset').addEventListener('click', () => change(draft => { draft.viewport = { zoom: 1, x: 0, y: 0 }; }, false, false));
  $('#undo').addEventListener('click', () => restoreHistory(history.undo()));
  $('#redo').addEventListener('click', () => restoreHistory(history.redo()));
  $('#footer-warnings').addEventListener('click', () => {
    if ($('#properties').hidden) togglePanel('properties');
    $('#validation').open = true;
    $('#validation summary').focus();
  });
  $('#dismiss-notice').addEventListener('click', () => {
    if (persistence.blocked) {
      openConflict();
    } else {
      $('#notice').hidden = true;
    }
  });
  saveButton.addEventListener('click', () => {
    if (persistence.blocked) return openConflict();
    persistence.flush();
  });

  attachDrag({
    canvas, scene, getModel: () => model, targetOf, select, insert, connect, draw: paint, commit, editText,
    getMode: () => ({ insert: mode === 'insert', pan: mode === 'pan', edge: Boolean(edgeTypes[mode]) })
  });
  canvas.addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    zoomBy(event.deltaY < 0 ? 1.12 : 1 / 1.12, svgPoint(canvas, event));
  }, { passive: false });
  workspace.addEventListener('keydown', event => {
    if (event.target.closest('input, textarea, select, button, summary')) return;
    if (event.key === 'Escape') setMode('select');
    if (event.key === 'F2' && selection) {
      event.preventDefault();
      editText(selection);
    }
    if (event.key === 'Delete' && selection) {
      event.preventDefault();
      deleteSelection();
    }
    if (event.key === 'Enter' && canvas.contains(event.target)) {
      const hit = targetOf(event.target);
      if (mode === 'insert') {
        const view = model.viewport;
        insert({ x: (canvas.clientWidth / 2 - view.x) / view.zoom, y: (canvas.clientHeight / 2 - view.y) / view.zoom });
      } else if (hit && edgeTypes[mode] && hit.collection === 'nodes') connect(hit.id);
      else if (hit) select(hit);
      event.preventDefault();
    }
  });
  document.addEventListener('keydown', event => {
    if (!(event.ctrlKey || event.metaKey) || event.target.closest('dialog')) return;
    const key = event.key.toLowerCase();
    if (key === 's') {
      event.preventDefault();
      if (persistence.blocked) openConflict();
      else persistence.flush();
    } else if (['z', 'y'].includes(key) && !event.target.closest('input, textarea, select')) {
      event.preventDefault();
      restoreHistory(key === 'y' || event.shiftKey ? history.redo() : history.undo());
    }
  });
  $('#cancel-text').addEventListener('click', () => textDialog.close());
  textForm.addEventListener('submit', event => {
    event.preventDefault();
    const { id: itemId, collection, key } = textSelection;
    change(draft => {
      const value = textForm.elements.text.value;
      draft[collection].find(item => item.id === itemId)[key] = key === 'guard' ? value.trim().replace(/^\[(.*)\]$/, '$1') : value;
    });
    textDialog.close();
  });

  for (const button of document.querySelectorAll('[data-export]')) {
    button.disabled = false;
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await exportDiagram(model, diagram.title, button.dataset.export);
        $('#export-menu').open = false;
      } catch (error) { notice(error.message); }
      finally { button.disabled = false; }
    });
  }

  $('#resolve-conflict').addEventListener('click', openConflict);
  conflictDialog.addEventListener('close', resolveConflict);
  window.addEventListener('offline', () => showState(persistence.blocked ? 'conflict' : 'offline'));
  window.addEventListener('online', () => {
    $('#connection-status').textContent = 'En línea';
    persistence.reconnect();
  });
  window.addEventListener('beforeunload', event => {
    if (persistence.dirty) event.preventDefault();
  });
}

function openConflict() {
  conflictDialog.returnValue = '';
  conflictDialog.showModal();
}

async function resolveConflict() {
  const action = conflictDialog.returnValue;
  if (!['copy', 'server'].includes(action)) return;
  resolving = workspace.inert = true;
  try {
    if (action === 'copy') {
      const copy = await api('/diagrams', {
        method: 'POST', body: { title: diagram.title.slice(0, 110) + ' (copia)', content: model }, userId: user.id
      });
      await persistence.clear();
      location.replace('/editor?id=' + encodeURIComponent(copy.id));
      return;
    }
    const current = await api(diagramPath(id), { userId: user.id });
    await persistence.clear();
    diagram = current;
    persistence.diagram = current;
    persistence.version = current.version;
    persistence.blocked = false;
    model = current.content;
    history.past = [];
    history.future = [];
    selection = null;
    $('#document-title').textContent = diagram.title;
    setMode('select');
    properties();
    updateWarnings();
    showState('saved');
  } catch (error) {
    showState('conflict', error.message);
  } finally {
    resolving = workspace.inert = false;
  }
}

try {
  if (!id) throw new Error('Selecciona un diagrama desde el panel.');
  ({ user } = await api('/auth/me'));
  diagram = await api(diagramPath(id), { userId: user.id });
  model = diagram.content;
  $('#document-title').textContent = diagram.title;
  document.title = diagram.title + ' · ActiUML';
  persistence = new Persistence({ user, diagram, getContent: () => model, showState });
  const drafts = await listDocumentDrafts(user.id, id).catch(() => []);
  if (drafts.length) model = await persistence.restore(drafts) ?? model;
  bind();
  workspace.hidden = false;
  setMode('select');
  properties();
  updateWarnings();
  if (!persistence.dirty) showState('saved');
} catch (error) {
  if (error.status === 401) location.replace('/');
  else {
    $('#save-state').textContent = 'Editor no disponible';
    pageError.textContent = error.message;
  }
}
