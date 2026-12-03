import { circular, connectionError, edgeTypes, elements, labeled, partitionAt, ports } from './model.js';
import { edgeGeometry, midpoint } from './connections.js';
import { ink } from './shapes.js';

const portNames = ['Automático', 'Arriba', 'Derecha', 'Abajo', 'Izquierda'];
const find = (model, selection) => model[selection.collection].find(item => item.id === selection.id);

export function renderProperties(container, model, selection, { change, remove, notice }) {
  container.replaceChildren();
  if (!selection) return;
  const data = find(model, selection);
  const title = document.createElement('p');
  title.className = 'property-type';
  container.append(title);

  function field(parent, label, value, spec, update, refresh = false) {
    const wrapper = document.createElement('label');
    wrapper.textContent = label;
    let input;
    if (spec.options) {
      input = document.createElement('select');
      for (const [key, name] of spec.options) input.append(new Option(name, key));
    } else if (spec.textarea) {
      input = document.createElement('textarea');
      input.rows = 2;
      input.maxLength = spec.maxLength;
    } else {
      input = document.createElement('input');
      Object.assign(input, spec);
    }
    input.value = value;
    let current = value;
    input.addEventListener('change', () => {
      let next = input.value;
      if (input.type === 'number') {
        const parsed = input.valueAsNumber;
        if (!Number.isFinite(parsed)) {
          input.value = current;
          return;
        }
        next = Math.max(Number(input.min), Math.min(Number(input.max), parsed));
        input.value = next;
      }
      change((draft, item) => update(draft, item, next), refresh);
      current = input.value;
    });
    wrapper.append(input);
    parent.append(wrapper);
    return input;
  }

  function row() {
    const line = document.createElement('div');
    line.className = 'property-row';
    container.append(line);
    return line;
  }

  function button(parent, label, action, className = '') {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.className = className;
    button.addEventListener('click', action);
    parent.append(button);
    return button;
  }

  const number = (min = -100000, max = 100000) => ({ type: 'number', min, max, step: 'any' });
  const modify = key => (_draft, item, value) => { item[key] = value; };

  function move(draft, item, key, value) {
    const delta = value - item[key];
    item[key] = value;
    if (selection.collection === 'partitions') {
      for (const node of draft.nodes.filter(node => node.partitionId === item.id)) {
        node[key] = Math.max(-100000, Math.min(100000, node[key] + delta));
      }
    } else {
      item.partitionId = partitionAt(draft, item);
    }
  }

  function size(draft, item, key, value) {
    item[key] = value;
    if (selection.collection === 'nodes') {
      item.partitionId = partitionAt(draft, item);
    } else {
      for (const node of draft.nodes) node.partitionId = partitionAt(draft, node);
    }
  }

  if (selection.collection === 'edges') {
    title.textContent = edgeTypes[data.type];
    field(container, 'Tipo de flujo', data.type, { options: Object.entries(edgeTypes) }, modify('type'), true);
    const guard = field(container, 'Condición de guarda', data.guard, { maxLength: 120 }, (_draft, item, value) => {
      item.guard = guard.value = value.trim().replace(/^\[(.*)\]$/, '$1');
    });

    const options = model.nodes.map((node, index) => [node.id, node.text || elements[node.type][0] + ' ' + (index + 1)]);
    for (const [key, label] of [['sourceId', 'Origen'], ['targetId', 'Destino']]) {
      const input = field(container, label, data[key], { options }, (draft, item, value) => {
        const previous = item[key];
        item[key] = value;
        const error = connectionError(draft.nodes.find(node => node.id === item.sourceId), draft.nodes.find(node => node.id === item.targetId));
        if (error) {
          item[key] = previous;
          input.value = previous;
          notice(error);
        }
      });
    }
    const anchors = row();
    const optionsByPort = ports.map((port, index) => [port, portNames[index]]);
    field(anchors, 'Anclaje de origen', data.sourcePort, { options: optionsByPort }, modify('sourcePort'));
    field(anchors, 'Anclaje de destino', data.targetPort, { options: optionsByPort }, modify('targetPort'));

    data.waypoints.forEach((point, index) => {
      const line = document.createElement('div');
      line.className = 'waypoint-row';
      for (const [key, axis] of [['x', 'X'], ['y', 'Y']]) {
        field(line, 'Punto ' + (index + 1) + ' ' + axis, point[key], number(), (_draft, item, value) => {
          item.waypoints[index][key] = value;
        });
      }
      const drop = button(line, '×', () => change((_draft, item) => { item.waypoints.splice(index, 1); }, true));
      drop.setAttribute('aria-label', 'Eliminar punto ' + (index + 1));
      container.append(line);
    });
    button(container, 'Añadir punto intermedio', () => change((draft, item) => {
      const points = edgeGeometry(item, new Map(draft.nodes.map(node => [node.id, node])));
      if (!item.waypoints.length) {
        item.waypoints.push(midpoint(points));
        return;
      }
      let longest = 0;
      for (let i = 1; i < points.length - 1; i++) {
        const segment = i => Math.hypot(points[i].x - points[i + 1].x, points[i].y - points[i + 1].y);
        if (segment(i) > segment(longest)) longest = i;
      }
      item.waypoints.splice(longest, 0, midpoint(points.slice(longest, longest + 2)));
    }, true)).disabled = data.waypoints.length >= 32;
  } else {
    const isPartition = selection.collection === 'partitions';
    title.textContent = isPartition ? 'Partición de actividad' : elements[data.type][0];
    if (isPartition) {
      field(container, 'Nombre', data.name, { maxLength: 100 }, modify('name'));
      field(container, 'Orientación', data.orientation, { options: [['vertical', 'Vertical'], ['horizontal', 'Horizontal']] }, modify('orientation'));
    } else if (labeled.includes(data.type)) {
      field(container, 'Texto', data.text, { textarea: true, maxLength: 200 }, modify('text'));
    }
    const position = row();
    field(position, 'Posición X', data.x, number(), (draft, item, value) => move(draft, item, 'x', value));
    field(position, 'Posición Y', data.y, number(), (draft, item, value) => move(draft, item, 'y', value));
    if (isPartition || !circular.includes(data.type)) {
      const dimensions = row();
      const min = isPartition ? 80 : 8;
      field(dimensions, 'Ancho', data.width, number(min, 4000), (draft, item, value) => size(draft, item, 'width', value));
      field(dimensions, 'Alto', data.height, number(min, 4000), (draft, item, value) => size(draft, item, 'height', value));
    }
    if (!isPartition) {
      const colors = row();
      const solid = ['initial', 'fork', 'join'].includes(data.type);
      field(colors, 'Relleno', data.style?.fill ?? (solid ? ink : '#ffffff'), { type: 'color' }, (_draft, item, value) => {
        item.style ??= {};
        item.style.fill = value;
      });
      field(colors, 'Borde', data.style?.stroke ?? ink, { type: 'color' }, (_draft, item, value) => {
        item.style ??= {};
        item.style.stroke = value;
      });
      field(container, 'Grosor de borde', data.style?.strokeWidth ?? 2, number(1, 12), (_draft, item, value) => {
        item.style ??= {};
        item.style.strokeWidth = value;
      });
      if (data.partitionId) {
        const room = document.createElement('p');
        room.className = 'muted property-type';
        room.textContent = 'Carril: ' + model.partitions.find(p => p.id === data.partitionId).name;
        container.append(room);
      }
    }
  }
  button(container, 'Eliminar', remove, 'danger');
}
