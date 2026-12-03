export function client(origin) {
  let cookie;
  let token;
  return async (path, options = {}) => {
    const { method = 'GET', body, csrf = true, requestOrigin = origin } = options;
    const headers = { Origin: requestOrigin };
    if (cookie) headers.Cookie = cookie;
    if (csrf && token) headers['X-CSRF-Token'] = token;
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(origin + path, {
      method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'manual'
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';', 1)[0];
    const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
    if (data?.token) token = data.token;
    return { status: response.status, data, headers: response.headers };
  };
}
