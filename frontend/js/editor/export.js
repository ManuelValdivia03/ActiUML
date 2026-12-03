import { renderDiagram } from './renderer.js';
import { svgElement, svgNs } from './shapes.js';

let pdfLoader;

function loadPdf() {
  pdfLoader ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/jspdf.js';
    script.onload = () => resolve(globalThis.jspdf.jsPDF);
    script.onerror = () => {
      script.remove();
      pdfLoader = undefined;
      reject(new Error('No se pudo cargar el exportador PDF.'));
    };
    document.head.append(script);
  });
  return pdfLoader;
}

function makeSvg(model) {
  if (!model.nodes.length && !model.partitions.length) throw new Error('Añade algún elemento para exportar el diagrama.');
  const svg = svgElement('svg', { xmlns: svgNs, class: 'visually-hidden', 'aria-hidden': 'true' });
  const { defs, content } = renderDiagram(model);
  svg.append(defs, content);
  document.body.append(svg);
  let bounds;
  try { bounds = content.getBBox(); }
  finally { svg.remove(); }
  const pad = 23;
  const width = Math.ceil(bounds.width) + 2 * pad;
  const height = Math.ceil(bounds.height) + 2 * pad;
  svg.removeAttribute('class');
  svg.removeAttribute('aria-hidden');
  svg.setAttribute('viewBox', [bounds.x - pad, bounds.y - pad, width, height].join(' '));
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);
  const xml = new XMLSerializer().serializeToString(svg);
  return { blob: new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }), width, height };
}

async function rasterize({ blob, width, height }, opaque) {
  const href = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = href;
    await image.decode();
    const scale = Math.min(2, 4096 / Math.max(width, height), Math.sqrt(10_000_000 / (width * height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(width * scale));
    canvas.height = Math.max(1, Math.ceil(height * scale));
    const ctx = canvas.getContext('2d');
    if (opaque) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(href);
  }
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function exportDiagram(model, title, format) {
  const svg = makeSvg(model);
  const filename = (title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '') || 'ActiUML') + '.' + format;
  if (format === 'svg') {
    download(svg.blob, filename);
    return;
  }
  const canvas = await rasterize(svg, format === 'pdf');
  if (format === 'png') {
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('No se pudo generar la imagen PNG.');
    download(png, filename);
    return;
  }
  const JsPDF = await loadPdf();
  const pdf = new JsPDF({ orientation: svg.width > svg.height ? 'landscape' : 'portrait', format: 'a4' });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const ratio = Math.min((pageW - 24) / svg.width, (pageH - 24) / svg.height);
  const width = svg.width * ratio;
  const height = svg.height * ratio;
  pdf.addImage(canvas, 'PNG', (pageW - width) / 2, (pageH - height) / 2, width, height);
  download(pdf.output('blob'), filename);
}
