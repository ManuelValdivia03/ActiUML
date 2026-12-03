export const elements = {
  initial: ['Inicio', 24, 24, '●'],
  action: ['Acción', 152, 58, '▢'],
  decision: ['Decisión', 52, 52, '◇'],
  merge: ['Fusión', 52, 52, '◇'],
  fork: ['Bifurcación', 112, 8, '▬'],
  join: ['Unión', 112, 8, '▬'],
  activityFinal: ['Fin de actividad', 30, 30, '◉'],
  flowFinal: ['Fin de flujo', 30, 30, '⊗'],
  object: ['Nodo de objeto', 140, 54, '□']
};
export const ports = ['auto', 'top', 'right', 'bottom', 'left'];
export const edgeTypes = { controlFlow: 'Flujo de control', objectFlow: 'Flujo de objeto' };
export const labeled = ['action', 'object'];
export const circular = ['initial', 'activityFinal', 'flowFinal'];

export function emptyDocument() {
  return {
    schemaVersion: 1,
    nodes: [],
    edges: [],
    partitions: [],
    viewport: { zoom: 1, x: 0, y: 0 },
    settings: { grid: true, snapToGrid: true }
  };
}

export function connectionError(source, target) {
  if (!source || !target) return 'Selecciona dos nodos existentes.';
  if (target.type === 'initial') return 'El nodo inicial no admite entradas.';
  if (['activityFinal', 'flowFinal'].includes(source.type)) return 'El nodo final no admite salidas.';
  return '';
}

export function warnings(model) {
  const messages = [];
  for (const node of model.nodes) {
    const incoming = model.edges.filter(edge => edge.targetId === node.id);
    const outgoing = model.edges.filter(edge => edge.sourceId === node.id);
    if (node.type === 'decision' && (outgoing.length < 2 || outgoing.some(edge => !edge.guard.trim()))) {
      messages.push('Cada decisión requiere al menos dos salidas con guardas.');
    }
    if (node.type === 'merge' && incoming.length < 2) messages.push('Cada fusión reúne al menos dos entradas alternativas.');
    if (node.type === 'fork' && outgoing.length < 2) messages.push('Cada bifurcación requiere al menos dos salidas.');
    if (node.type === 'join' && incoming.length < 2) messages.push('Cada unión requiere al menos dos entradas.');
  }
  return [...new Set(messages)];
}

export function removeElement(model, collection, id) {
  model[collection] = model[collection].filter(item => item.id !== id);
  if (collection === 'nodes') model.edges = model.edges.filter(edge => edge.sourceId !== id && edge.targetId !== id);
  if (collection === 'partitions') {
    for (const node of model.nodes) {
      if (node.partitionId === id) node.partitionId = null;
    }
  }
}

export function partitionAt(model, node) {
  const x = node.x + node.width / 2;
  const y = node.y + node.height / 2;
  return [...model.partitions].reverse().find(p =>
    x >= p.x && x <= p.x + p.width && y >= p.y && y <= p.y + p.height)?.id ?? null;
}

export function sameContent(a, b) {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') {
    // JSON numbers can round slightly when MySQL converts them back to text.
    return Math.abs(a - b) <= Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b));
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every(key => Object.hasOwn(b, key) && sameContent(a[key], b[key]));
}
