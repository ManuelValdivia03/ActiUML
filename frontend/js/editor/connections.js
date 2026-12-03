const center = node => ({ x: node.x + node.width / 2, y: node.y + node.height / 2 });

function anchor(node, port, toward) {
  const origin = center(node);
  if (port === 'auto') {
    const dx = (toward.x - origin.x) / node.width;
    const dy = (toward.y - origin.y) / node.height;
    port = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'top' : 'bottom');
  }
  switch (port) {
    case 'top': return { x: origin.x, y: node.y };
    case 'right': return { x: node.x + node.width, y: origin.y };
    case 'bottom': return { x: origin.x, y: node.y + node.height };
    case 'left': return { x: node.x, y: origin.y };
  }
}

export function edgeGeometry(edge, nodes) {
  const source = nodes.get(edge.sourceId);
  const target = nodes.get(edge.targetId);
  let bends = edge.waypoints;
  if (source === target && !bends.length) {
    const origin = center(source);
    const top = { x: origin.x, y: source.y - 32 };
    const right = { x: source.x + source.width + 32, y: origin.y };
    const from = anchor(source, edge.sourcePort === 'auto' ? 'right' : edge.sourcePort, right);
    const to = anchor(target, edge.targetPort === 'auto' ? 'top' : edge.targetPort, top);
    const corners = [
      { x: source.x - 32, y: source.y - 32 }, { x: right.x, y: top.y },
      { x: right.x, y: source.y + source.height + 32 }, { x: source.x - 32, y: source.y + source.height + 32 }
    ];
    const sides = [
      { point: top, match: p => p.y === source.y },
      { point: right, match: p => p.x === source.x + source.width },
      { point: { x: origin.x, y: corners[2].y }, match: p => p.y === source.y + source.height },
      { point: { x: corners[0].x, y: origin.y }, match: p => p.x === source.x }
    ];
    let index = sides.findIndex(side => side.match(from));
    const end = sides.findIndex(side => side.match(to));
    bends = [sides[index].point];
    do {
      bends.push(corners[(index + 1) % 4]);
      index = (index + 1) % 4;
    } while (index !== end);
    return [from, ...bends, sides[end].point, to];
  }
  return [
    anchor(source, edge.sourcePort, bends[0] ?? center(target)),
    ...bends,
    anchor(target, edge.targetPort, bends.at(-1) ?? center(source))
  ];
}

export function midpoint(points) {
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  let half = points.slice(1).reduce((sum, point, i) => sum + distance(point, points[i]), 0) / 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const length = distance(a, b);
    if (length && half <= length) return { x: a.x + (b.x - a.x) * half / length, y: a.y + (b.y - a.y) * half / length };
    half -= length;
  }
  return points[0];
}
