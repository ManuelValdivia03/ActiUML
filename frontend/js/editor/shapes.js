export const svgNs = 'http://www.w3.org/2000/svg';
export const ink = '#17243a';

export function svgElement(name, attrs = {}, value) {
  const element = document.createElementNS(svgNs, name);
  for (const [key, val] of Object.entries(attrs)) element.setAttribute(key, val);
  if (value !== undefined) element.textContent = value;
  return element;
}

export function svgText(x, y, value, attrs = {}) {
  return svgElement('text', {
    x, y, fill: ink, 'font-family': 'system-ui, sans-serif', 'font-size': 13,
    'dominant-baseline': 'central', ...attrs
  }, value);
}

function textLines(text, width, height) {
  const limit = Math.max(2, Math.floor((width - 14) / 9));
  const rows = Math.max(1, Math.floor((height - 8) / 15));
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      if (line && (line + ' ' + word).length > limit) {
        lines.push(line);
        line = '';
      }
      const chars = Array.from(word);
      while (chars.length > limit) lines.push(chars.splice(0, limit).join(''));
      line = (line ? line + ' ' : '') + chars.join('');
    }
    lines.push(line);
  }
  if (lines.length > rows) lines[rows - 1] = lines[rows - 1].slice(0, limit - 1) + '…';
  return lines.slice(0, rows);
}

export function drawNode(group, node) {
  const { x, y, width, height, type } = node;
  const cx = x + width / 2;
  const cy = y + height / 2;
  const style = { fill: node.style?.fill ?? '#ffffff', stroke: node.style?.stroke ?? ink, 'stroke-width': node.style?.strokeWidth ?? 2 };
  const control = node.style?.fill ?? ink;
  if (['initial', 'activityFinal', 'flowFinal'].includes(type)) {
    group.append(svgElement('ellipse', { cx, cy, rx: width / 2, ry: height / 2, ...style, fill: type === 'initial' ? control : style.fill }));
    if (type === 'activityFinal') group.append(svgElement('ellipse', { cx, cy, rx: width * .31, ry: height * .31, fill: style.stroke }));
    if (type === 'flowFinal') {
      const dx = width * .22, dy = height * .22;
      group.append(svgElement('path', { d: `M${cx-dx} ${cy-dy}L${cx+dx} ${cy+dy}M${cx+dx} ${cy-dy}L${cx-dx} ${cy+dy}`, fill: 'none', stroke: style.stroke, 'stroke-width': style['stroke-width'] }));
    }
    return;
  }
  if (type === 'decision' || type === 'merge') {
    group.append(svgElement('polygon', { points: `${cx},${y} ${x+width},${cy} ${cx},${y+height} ${x},${cy}`, ...style }));
    return;
  }
  const bar = type === 'fork' || type === 'join';
  group.append(svgElement('rect', { x, y, width, height, rx: type === 'action' ? 12 : 0, ...style, fill: bar ? control : style.fill }));
  if (!bar) {
    const lines = textLines(node.text, width, height);
    lines.forEach((line, i) => group.append(svgText(cx, cy + (i - (lines.length - 1) / 2) * 15, line, { 'text-anchor': 'middle' })));
  }
}

export function drawPartition(group, p) {
  const { x, y, width, height, orientation, name } = p;
  const vertical = orientation === 'vertical';
  group.append(
    svgElement('rect', { x, y, width, height, fill: '#ffffff', 'fill-opacity': .65, stroke: '#7686a0', 'stroke-width': 1.5 }),
    svgElement('rect', { x, y, width: vertical ? width : 32, height: vertical ? 32 : height, fill: '#eaf0fa', stroke: '#7686a0', 'stroke-width': 1.5 })
  );
  const tx = x + (vertical ? width / 2 : 16);
  const ty = y + (vertical ? 16 : height / 2);
  const limit = Math.max(3, Math.floor(((vertical ? width : height) - 16) / 8));
  const label = name.length > limit ? name.slice(0, limit - 1) + '…' : name;
  group.append(svgText(tx, ty, label, {
    'text-anchor': 'middle', 'font-weight': 650, ...(vertical ? {} : { transform: `rotate(-90 ${tx} ${ty})` })
  }));
}
