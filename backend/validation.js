import { elements, ports, edgeTypes, connectionError } from '../frontend/js/editor/model.js';

export class HttpError extends Error {
  constructor(status, message, fields) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const number = (value, min = -100000, max = 100000) => Number.isFinite(value) && value >= min && value <= max;
const string = (value, max) => typeof value === 'string' && value.length <= max;
const id = value => string(value, 80) && /^[a-z0-9_-]+$/i.test(value);
const color = value => typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value);
const point = value => record(value) && number(value.x) && number(value.y);
const rect = value => point(value) && number(value.width, 8, 4000) && number(value.height, 8, 4000);
const style = value => value === undefined || (record(value)
  && (value.fill === undefined || color(value.fill))
  && (value.stroke === undefined || color(value.stroke))
  && (value.strokeWidth === undefined || number(value.strokeWidth, 1, 12)));

export function hasValidContent(content) {
  if (!record(content) || content.schemaVersion !== 1) return false;
  const { nodes, edges, partitions, viewport, settings } = content;
  if (!Array.isArray(nodes) || nodes.length > 500 || !Array.isArray(edges) || edges.length > 1000
    || !Array.isArray(partitions) || partitions.length > 100) return false;
  if (!point(viewport) || !number(viewport.zoom, 0.25, 3) || !record(settings)
    || typeof settings.grid !== 'boolean' || typeof settings.snapToGrid !== 'boolean') return false;

  const ids = new Set();
  for (const item of [...partitions, ...nodes, ...edges]) {
    if (!record(item) || !id(item.id) || ids.has(item.id)) return false;
    ids.add(item.id);
  }
  const partitionIds = new Set(partitions.map(item => item.id));
  const nodeById = new Map(nodes.map(item => [item.id, item]));
  return partitions.every(item => rect(item) && item.width >= 80 && item.height >= 80
    && string(item.name, 100) && ['horizontal', 'vertical'].includes(item.orientation))
    && nodes.every(item => rect(item) && typeof item.type === 'string' && Object.hasOwn(elements, item.type) && string(item.text, 200)
      && (item.partitionId === null || partitionIds.has(item.partitionId)) && style(item.style))
    && edges.every(item => typeof item.type === 'string' && Object.hasOwn(edgeTypes, item.type) && string(item.guard, 120)
      && ports.includes(item.sourcePort) && ports.includes(item.targetPort)
      && Array.isArray(item.waypoints) && item.waypoints.length <= 32 && item.waypoints.every(point)
      && !connectionError(nodeById.get(item.sourceId), nodeById.get(item.targetId)));
}

export function readTitle(value) {
  if (!string(value, 120) || !value.trim()) throw new HttpError(400, 'El título debe tener entre 1 y 120 caracteres.');
  return value.trim();
}

export function readCredentials(body, register) {
  const raw = record(body) ? body : {};
  const email = typeof raw.email === 'string' ? raw.email.trim().toLowerCase() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const password = raw.password;
  const fields = {};
  if (!string(email, 254) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.email = 'Escribe un correo válido.';
  if (register && /[<>,;:"()\[\]\\]/.test(email)) fields.email = 'Escribe un correo válido.';
  if (typeof password !== 'string' || [...password].length < 8 || Buffer.byteLength(password) > 72) {
    fields.password = 'Usa al menos 8 caracteres y un máximo de 72 bytes UTF-8.';
  }
  if (register && (!name || !string(name, 100))) fields.name = 'Escribe un nombre de hasta 100 caracteres.';
  if (register && password !== raw.confirmation) fields.confirmation = 'Las contraseñas deben coincidir.';
  if (Object.keys(fields).length) throw new HttpError(400, 'Revisa los campos indicados.', fields);
  return { email, name, password };
}
