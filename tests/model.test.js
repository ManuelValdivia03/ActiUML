import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyDocument, partitionAt, removeElement, sameContent, warnings } from '../frontend/js/editor/model.js';
import { edgeGeometry } from '../frontend/js/editor/connections.js';
import { History } from '../frontend/js/editor/history.js';
import { hasValidContent, readCredentials } from '../backend/validation.js';

const node = (id, type, x, y) => ({ id, type, x, y, width: 40, height: 40, text: '', partitionId: null });
const edge = (sourceId, targetId) => ({
  id: 'edge', type: 'controlFlow', sourceId, targetId, sourcePort: 'auto', targetPort: 'auto', guard: '', waypoints: []
});

test('valida tipos, referencias, posiciones y reglas de extremos', () => {
  const document = emptyDocument();
  document.nodes = [node('start', 'initial', 70, 0), node('end', 'activityFinal', 70, 120)];
  document.edges = [edge('start', 'end')];
  assert.equal(hasValidContent(document), true);
  for (const change of [
    draft => { draft.edges[0].targetId = 'start'; },
    draft => { draft.edges[0].sourceId = 'end'; },
    draft => { draft.edges[0].targetId = 'missing'; },
    draft => { draft.nodes[0].x = Infinity; },
    draft => { draft.nodes[0].type = ['initial']; },
    draft => { draft.nodes[0].style = { fill: 'url(otro)' }; },
    draft => { draft.nodes[0].partitionId = 'missing'; },
    draft => { draft.edges[0].id = 'start'; }
  ]) {
    const invalid = structuredClone(document);
    change(invalid);
    assert.equal(hasValidContent(invalid), false);
  }
});

test('las advertencias no invalidan los borradores', () => {
  const document = emptyDocument();
  document.nodes = ['decision', 'merge', 'fork', 'join'].map((type, i) => node(type, type, 0, 60 * i));
  assert.equal(warnings(document).length, 4);
  assert.equal(hasValidContent(document), true);
});

test('preserva conexiones al mover nodos y limpia referencias al borrar', () => {
  const before = emptyDocument();
  before.nodes = [node('a', 'action', 0, 0), node('b', 'action', 0, 200)];
  before.edges = [edge('a', 'b')];
  const map = () => new Map(before.nodes.map(item => [item.id, item]));
  assert.deepEqual(edgeGeometry(before.edges[0], map()), [{ x: 20, y: 40 }, { x: 20, y: 200 }]);
  before.nodes[0].x = 12;
  assert.deepEqual(edgeGeometry(before.edges[0], map())[0], { x: 32, y: 40 });
  const after = structuredClone(before);
  removeElement(after, 'nodes', 'a');
  assert.deepEqual(after.edges, []);
  const history = new History();
  history.record(before, after);
  assert.deepEqual(history.undo(), before);
  assert.deepEqual(history.redo(), after);
});

test('soporta ciclos sobre un nodo y carriles con asignación de nodos', () => {
  const document = emptyDocument();
  const action = node('a', 'action', 10, 20);
  document.nodes = [action];
  document.partitions = [{ id: 'lane', name: 'Cliente', x: 0, y: 0, width: 160, height: 300, orientation: 'vertical' }];
  action.partitionId = partitionAt(document, action);
  assert.equal(action.partitionId, 'lane');
  assert.equal(hasValidContent(document), true);
  assert.ok(edgeGeometry(edge('a', 'a'), new Map([['a', action]])).length > 3);
  removeElement(document, 'partitions', 'lane');
  assert.equal(action.partitionId, null);
});

test('normaliza correo y verifica límites de bcrypt en bytes', () => {
  const credentials = { name: ' Ada ', email: ' ADA@example.com ', password: 'una-clave' };
  const user = readCredentials({ ...credentials, confirmation: credentials.password }, true);
  assert.equal(user.email, 'ada@example.com');
  assert.equal(user.name, 'Ada');
  assert.throws(() => readCredentials({ ...credentials, password: 'ñ'.repeat(37) }, false), { status: 400 });
});

test('reconoce un borrador ya guardado aunque MySQL redondee coordenadas', () => {
  const local = emptyDocument();
  local.viewport.x = -96.69999999999993;
  const persisted = { ...local, viewport: { zoom: 1, x: -96.69999999999992, y: 0 } };
  assert.equal(sameContent(local, persisted), true);
  assert.equal(sameContent(local, { ...persisted, viewport: { ...persisted.viewport, y: 1 } }), false);
  assert.equal(sameContent(local, { ...persisted, settings: { ...persisted.settings, grid: false } }), false);
});
