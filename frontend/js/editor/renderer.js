import { elements, edgeTypes } from './model.js';
import { edgeGeometry, midpoint } from './connections.js';
import { svgElement, svgText, svgNs, drawNode, drawPartition, ink } from './shapes.js';

let renderId = 0;

function drawEdge(group, edge, points, marker, selection, interactive) {
  const d = points.map(({ x, y }, index) => `${index ? 'L' : 'M'}${x} ${y}`).join(' ');
  if (interactive) {
    group.append(svgElement('path', { d, fill: 'none', stroke: 'transparent', 'stroke-width': 16, 'pointer-events': 'stroke' }));
  }
  group.append(svgElement('path', {
    d, fill: 'none', stroke: selection ? '#426bb2' : ink, 'stroke-width': selection ? 3 : 1.8,
    'marker-end': `url(#${marker})`, 'stroke-linejoin': 'round', 'pointer-events': 'none'
  }));
  if (edge.guard.trim()) {
    const label = midpoint(points);
    group.append(svgText(label.x + 11, label.y - 10, '[' + edge.guard + ']', {
      stroke: '#ffffff', 'stroke-width': 4, 'paint-order': 'stroke', 'stroke-linejoin': 'round'
    }));
  }
}

export function renderDiagram(model, { selected, source, interactive = false } = {}) {
  const arrow = 'arrow-' + ++renderId;
  const defs = svgElement('defs');
  const marker = svgElement('marker', { id: arrow, viewBox: '0 0 12 12', refX: 11, refY: 6, markerWidth: 10, markerHeight: 10, markerUnits: 'userSpaceOnUse', orient: 'auto' });
  marker.append(svgElement('path', { d: 'M1 1L11 6L1 11', stroke: ink, fill: 'none', 'stroke-width': 1.5 }));
  defs.append(marker);

  const content = svgElement('g');
  const decorations = svgElement('g', { 'data-editor-only': 'true' });
  const nodes = new Map(model.nodes.map(node => [node.id, node]));

  function groupFor(collection, item, label) {
    const group = svgElement('g');
    if (interactive) {
      group.dataset.collection = collection;
      group.dataset.id = item.id;
      group.setAttribute('aria-label', label);
      group.setAttribute('role', 'button');
      group.setAttribute('tabindex', '0');
      group.setAttribute('aria-pressed', selected?.id === item.id);
    }
    content.append(group);
    return group;
  }

  function outline(item, resizable, isSource = false) {
    decorations.append(svgElement('rect', {
      x: item.x - 4, y: item.y - 4, width: item.width + 8, height: item.height + 8, rx: 4,
      fill: 'none', stroke: isSource ? '#15803d' : '#426bb2', 'stroke-width': 1.5,
      'stroke-dasharray': isSource ? '4 3' : '5 3', 'pointer-events': 'none'
    }));
    if (resizable) {
      const handle = svgElement('rect', {
        x: item.x + item.width - 4, y: item.y + item.height - 4, width: 9, height: 9, rx: 1,
        fill: '#ffffff', stroke: '#426bb2', 'stroke-width': 2, class: 'resize-handle'
      });
      handle.dataset.resize = 'true';
      handle.dataset.id = item.id;
      handle.dataset.collection = selected.collection;
      decorations.append(handle);
    }
  }

  for (const p of model.partitions) {
    drawPartition(groupFor('partitions', p, 'Partición ' + p.name), p);
    if (selected?.id === p.id) outline(p, true);
  }
  for (const edge of model.edges) {
    const points = edgeGeometry(edge, nodes);
    drawEdge(groupFor('edges', edge, edgeTypes[edge.type]), edge, points, arrow, selected?.id === edge.id, interactive);
    if (interactive && selected?.id === edge.id) {
      edge.waypoints.forEach((point, index) => {
        const handle = svgElement('circle', { cx: point.x, cy: point.y, r: 5, fill: '#fff', stroke: '#426bb2', 'stroke-width': 2, class: 'waypoint-handle' });
        Object.assign(handle.dataset, { waypoint: index, id: edge.id, collection: 'edges' });
        decorations.append(handle);
      });
    }
  }
  for (const node of model.nodes) {
    const label = elements[node.type][0];
    drawNode(groupFor('nodes', node, node.text ? label + ' ' + node.text : label), node);
    if (selected?.id === node.id || source === node.id) {
      outline(node, selected?.id === node.id && !['initial', 'activityFinal', 'flowFinal'].includes(node.type), source === node.id);
    }
  }
  return { defs, content, decorations };
}

export function approximateBounds(model) {
  const nodes = new Map(model.nodes.map(node => [node.id, node]));
  const points = [];
  for (const item of [...model.nodes, ...model.partitions]) {
    points.push(item, { x: item.x + item.width, y: item.y + item.height });
  }
  for (const edge of model.edges) points.push(...edgeGeometry(edge, nodes));
  if (!points.length) return '0 0 320 180';
  const xs = points.map(p => p.x);
  const ys = points.map(p => p.y);
  return [
    Math.min(...xs) - 18, Math.min(...ys) - 18,
    Math.max(...xs) - Math.min(...xs) + 36, Math.max(...ys) - Math.min(...ys) + 36
  ].join(' ');
}

export function previewDiagram(model) {
  const svg = svgElement('svg', { xmlns: svgNs, viewBox: approximateBounds(model), 'aria-hidden': 'true' });
  const { defs, content } = renderDiagram(model);
  svg.append(defs, content);
  return svg;
}
