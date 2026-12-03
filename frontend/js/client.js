let csrfToken;
let fetchingToken;

export class ApiError extends Error {
  constructor(status, data) {
    super(data.message ?? 'La solicitud no pudo completarse.');
    this.status = status;
    this.fields = data.fields;
  }
}

async function request(path, options) {
  let response;
  try {
    response = await fetch('/api' + path, options);
  } catch {
    throw new ApiError(0, { message: 'No se pudo conectar con ActiUML.' });
  }
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, data);
  return data;
}

export async function api(path, { method = 'GET', body, signal, userId } = {}) {
  const mutation = method !== 'GET';
  if (mutation && !csrfToken) {
    fetchingToken ??= request('/auth/csrf').then(data => data.token).finally(() => { fetchingToken = null; });
    csrfToken = await fetchingToken;
  }
  const options = { method, signal, headers: {} };
  if (userId !== undefined) options.headers['X-ActiUML-User'] = String(userId);
  if (mutation) options.headers['X-CSRF-Token'] = csrfToken;
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  try {
    const result = await request(path, options);
    if (path.startsWith('/auth/') && result?.token) csrfToken = result.token;
    return result;
  } catch (error) {
    if (mutation && error.status === 403 && csrfToken) {
      csrfToken = undefined;
      fetchingToken ??= request('/auth/csrf').then(data => data.token).finally(() => { fetchingToken = null; });
      csrfToken = await fetchingToken;
      options.headers['X-CSRF-Token'] = csrfToken;
      const result = await request(path, options);
      if (path.startsWith('/auth/') && result?.token) csrfToken = result.token;
      return result;
    }
    throw error;
  }
}

export const diagramPath = id => '/diagrams/' + encodeURIComponent(id);
