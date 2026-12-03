import { circular, partitionAt } from './model.js';

export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
export const coordinate = value => clamp(value, -100000, 100000);
export const gridSize = 16;
export const snap = (model, value) => coordinate(model.settings.snapToGrid ? Math.round(value / gridSize) * gridSize : Math.round(value));

export function svgPoint(element, event) {
  return new DOMPoint(event.clientX, event.clientY).matrixTransform(element.getScreenCTM().inverse());
}

export function attachDrag({ canvas, scene, getModel, getMode, select, targetOf, insert, connect, draw, commit, editText }) {
  let gesture;
  let lastTap;

  canvas.addEventListener('pointerdown', event => {
    if (gesture || ![0, 1].includes(event.button)) return;
    const mode = getMode();
    const hit = targetOf(event.target);
    if (event.button === 0 && mode.insert) {
      insert(svgPoint(scene, event));
      return;
    }
    if (event.button === 0 && mode.edge) {
      if (hit?.collection === 'nodes') connect(hit.id);
      return;
    }
    const pan = mode.pan || event.button === 1;
    if (!pan) select(hit, false);
    if (!pan && !hit) {
      select(null);
      return;
    }

    const model = getModel();
    const before = structuredClone(model);
    const element = pan ? canvas : scene;
    gesture = {
      id: event.pointerId, hit, pan, before,
      start: svgPoint(element, event), element, clientX: event.clientX, clientY: event.clientY
    };
    if (event.button === 1) event.preventDefault();
  });

  window.addEventListener('pointermove', event => {
    if (!gesture || event.pointerId !== gesture.id) return;
    const { before, hit, pan, start, element } = gesture;
    if (!pan && hit.collection === 'edges' && hit.waypoint === undefined) return;
    if (!gesture.preview) {
      if (Math.hypot(event.clientX - gesture.clientX, event.clientY - gesture.clientY) < 4) return;
      gesture.preview = true;
      canvas.setPointerCapture(event.pointerId);
    }
    const origin = pan ? svgPoint(canvas, event) : svgPoint(scene, event);
    const dx = origin.x - start.x;
    const dy = origin.y - start.y;
    const draft = structuredClone(before);
    if (pan) {
      draft.viewport.x = coordinate(before.viewport.x + dx);
      draft.viewport.y = coordinate(before.viewport.y + dy);
    } else {
      const item = draft[hit.collection].find(value => value.id === hit.id);
      if (hit.waypoint !== undefined) {
        const point = item.waypoints[hit.waypoint];
        point.x = snap(draft, point.x + dx);
        point.y = snap(draft, point.y + dy);
      } else if (hit.resize) {
        const min = hit.collection === 'partitions' ? 80 : 8;
        if (hit.collection === 'partitions' || !circular.includes(item.type)) {
          item.width = clamp(snap(draft, item.width + dx), min, 4000);
          item.height = clamp(snap(draft, item.height + dy), min, 4000);
        }
        if (hit.collection === 'partitions') {
          for (const node of draft.nodes) node.partitionId = partitionAt(draft, node);
        } else item.partitionId = partitionAt(draft, item);
      } else {
        const previous = { x: item.x, y: item.y };
        item.x = snap(draft, item.x + dx);
        item.y = snap(draft, item.y + dy);
        if (hit.collection === 'partitions') {
          for (const node of draft.nodes.filter(node => node.partitionId === item.id)) {
            node.x = coordinate(node.x + item.x - previous.x);
            node.y = coordinate(node.y + item.y - previous.y);
          }
        } else item.partitionId = partitionAt(draft, item);
      }
    }
    gesture.result = draft;
    draw(draft);
  });

  function finish(event) {
    if (!gesture || event.pointerId !== gesture.id) return;
    const result = event.type === 'pointerup' ? gesture.result : null;
    const previous = gesture;
    gesture = null;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (result) {
      lastTap = null;
      commit(result);
      return;
    }
    if (previous.preview) draw(getModel());
    if (event.type !== 'pointerup' || previous.pan) return;
    select(previous.hit);
    const closeToStart = Math.hypot(event.clientX - previous.clientX, event.clientY - previous.clientY) < 7;
    if (!closeToStart || previous.hit.resize || previous.hit.waypoint !== undefined) return;
    const now = performance.now();
    if (lastTap?.id === previous.hit.id && now - lastTap.at < 400) {
      editText(previous.hit);
      lastTap = null;
    } else {
      lastTap = { id: previous.hit.id, at: now };
    }
  }

  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
  canvas.addEventListener('lostpointercapture', finish);
}
