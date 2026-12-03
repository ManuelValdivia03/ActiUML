import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import expressSession from 'express-session';
import mysqlSession from 'express-mysql-session';
import mysql from 'mysql2/promise';
import { createApp } from '../backend/app.js';
import { mysqlRepository } from '../backend/repository.js';
import { createEmailVerification } from '../backend/email-verification.js';
import { emptyDocument } from '../frontend/js/editor/model.js';

function client(origin) {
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

test('API, sesiones persistentes y control de versiones con MySQL', {
  skip: process.env.ACTIUML_TEST_MYSQL !== '1' && 'Activa ACTIUML_TEST_MYSQL=1 con una base de pruebas.'
}, async t => {
  const pool = mysql.createPool({
    host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_USER ?? 'actiuml', password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME ?? 'actiuml'
  });
  const Store = mysqlSession(expressSession);
  const store = new Store({ createDatabaseTable: false, endConnectionOnClose: false }, pool);
  await store.onReady();

  const sentCodes = new Map();
  let simulateFailure = false;
  const secret = randomBytes(32).toString('hex');
  const verification = createEmailVerification({
    pool, secret,
    async sendCode(email, code, minutes) {
      assert.equal(minutes, 10);
      assert.match(code, /^\d{6}$/);
      if (simulateFailure) throw Object.assign(new Error('Conexión SMTP de prueba interrumpida'), { code: 'ETEST' });
      sentCodes.set(email, code);
    }
  });
  const server = http.createServer(createApp({ repository: mysqlRepository(pool), verification, store, secret }));
  const marker = randomUUID();
  const email = prefix => prefix + '-' + marker + '@example.com';
  const password = 'clave-válida-123';
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    try {
      await pool.execute('DELETE FROM users WHERE email IN (?, ?)', [email('ada'), email('grace')]);
    } finally {
      await store.close();
      await pool.end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const ada = client(origin);
  const grace = client(origin);
  const post = body => ({ method: 'POST', body });

  assert.equal((await ada('/editor.html')).status, 302);
  assert.equal((await ada('/%65ditor.html')).status, 404);
  assert.equal((await ada('/api/diagrams')).status, 401);
  assert.equal((await ada('/api/auth/register', post({}))).status, 403);
  const anonymous = await ada('/api/auth/csrf');
  const adaBody = { name: 'Ada', email: email('ada'), password, confirmation: password };
  assert.equal((await ada('/api/auth/register', { ...post(adaBody), requestOrigin: 'https://example.com' })).status, 403);
  const registered = await ada('/api/auth/register', post(adaBody));
  assert.equal(registered.status, 201);
  assert.notEqual(registered.headers.get('set-cookie').split(';')[0], anonymous.headers.get('set-cookie').split(';')[0]);
  assert.match(registered.headers.get('set-cookie'), /HttpOnly/);
  assert.match(registered.headers.get('set-cookie'), /SameSite=Lax/);
  const [[stored]] = await pool.execute('SELECT password_hash FROM users WHERE email = ?', [email('ada')]);
  assert.match(stored.password_hash, /^\$2[aby]\$12\$/);
  const [[sessions]] = await pool.execute('SELECT COUNT(*) AS count FROM sessions WHERE data LIKE ?', ['%' + email('ada') + '%']);
  assert.equal(Number(sessions.count), 1);
  assert.equal(registered.data.pending.delivery, 'sent');
  assert.equal(registered.data.pending.email, email('ada'));
  assert.equal(registered.data.pending.code, undefined);
  assert.equal((await ada('/editor')).status, 302);
  assert.equal((await ada('/verify')).status, 200);
  assert.equal((await ada('/api/auth/me')).status, 401);
  assert.equal((await ada('/api/diagrams', post({ title: 'Aún sin acceso' }))).status, 401);
  const [[pending]] = await pool.execute(
    'SELECT u.email_verified_at, v.code_hash FROM users u JOIN email_verifications v ON u.id = v.user_id WHERE u.email = ?',
    [email('ada')]
  );
  assert.equal(pending.email_verified_at, null);
  assert.equal(pending.code_hash.length, 32);

  const confirmPath = '/api/auth/verification/confirm';
  const resendPath = '/api/auth/verification/resend';
  const firstCode = sentCodes.get(email('ada'));
  const status = await ada(resendPath, post());
  assert.ok(status.data.retryAfter > 0);
  assert.equal(sentCodes.get(email('ada')), firstCode);
  const wrongCode = firstCode === '000000' ? '000001' : '000000';
  assert.equal((await ada(confirmPath, post({ code: wrongCode }))).status, 400);
  assert.equal((await ada('/api/auth/verification')).data.attemptsLeft, 4);
  await pool.execute(
    'UPDATE email_verifications v JOIN users u ON v.user_id = u.id SET v.retry_at = NOW(3), v.expires_at = NOW(3) WHERE u.email = ?',
    [email('ada')]
  );
  assert.match((await ada(confirmPath, post({ code: firstCode }))).data.message, /ya no está disponible/);

  const retried = await ada(resendPath, post());
  assert.equal(retried.data.attemptsLeft, 5);
  const secondCode = sentCodes.get(email('ada'));
  assert.notEqual(secondCode, firstCode);
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal((await ada(confirmPath, post({ code: firstCode }))).status, attempt === 4 ? 429 : 400);
  }
  assert.equal((await ada(confirmPath, post({ code: secondCode }))).status, 429);
  await pool.execute('UPDATE email_verifications v JOIN users u ON v.user_id = u.id SET v.retry_at = NOW(3) WHERE u.email = ?', [email('ada')]);
  await ada(resendPath, post());
  const confirmed = await ada(confirmPath, post({ code: sentCodes.get(email('ada')) }));
  assert.equal(confirmed.status, 200);
  assert.notEqual(confirmed.headers.get('set-cookie').split(';')[0], registered.headers.get('set-cookie').split(';')[0]);
  assert.equal((await ada(confirmPath, post({ code: sentCodes.get(email('ada')) }))).status, 401);
  const [[verified]] = await pool.execute('SELECT email_verified_at FROM users WHERE email = ?', [email('ada')]);
  assert.ok(verified.email_verified_at);
  assert.equal((await ada('/editor')).status, 200);

  const created = await ada('/api/diagrams', post({ title: 'Proceso inicial' }));
  assert.equal(created.status, 201);
  const path = '/api/diagrams/' + created.data.id;
  const current = await ada(path);
  assert.deepEqual(current.data.content, emptyDocument());

  const content = emptyDocument();
  content.nodes.push({ id: 'act', type: 'action', x: 0, y: 0, width: 144, height: 56, text: '<b>Acción</b>', partitionId: null });
  const update = body => ({ method: 'PATCH', body: { version: 1, ...body } });
  const [invalid, winner] = await Promise.all([
    ada(path, update({ content: { ...content, nodes: [{ ...content.nodes[0], width: -1 }] } })),
    ada(path, update({ content, title: 'Proceso actualizado' }))
  ]);
  assert.equal(invalid.status, 400);
  assert.equal(winner.status, 200);
  assert.equal(winner.data.version, 2);
  const competing = await Promise.all([
    ada(path, { method: 'PATCH', body: { version: 2, title: 'Proceso A' } }),
    ada(path, { method: 'PATCH', body: { version: 2, title: 'Proceso B' } })
  ]);
  assert.deepEqual(competing.map(result => result.status).sort(), [200, 409]);
  assert.equal((await ada('/api/diagrams?q=PROCESO')).data.diagrams.length, 1);
  assert.equal((await ada('/api/diagrams?q=ausente')).data.diagrams.length, 0);
  assert.equal((await ada(path)).data.content.nodes[0].text, '<b>Acción</b>');

  await grace('/api/auth/csrf');
  simulateFailure = true;
  const graceAccount = await grace('/api/auth/register', post({ ...adaBody, name: 'Grace', email: email('grace') }));
  assert.equal(graceAccount.status, 201);
  assert.equal(graceAccount.data.pending.delivery, 'failed');
  assert.equal((await grace('/api/diagrams')).status, 401);
  simulateFailure = false;
  await pool.execute('UPDATE email_verifications v JOIN users u ON v.user_id = u.id SET v.retry_at = NOW(3) WHERE u.email = ?', [email('grace')]);
  const resumed = await grace('/api/auth/login', post({ email: email('grace'), password }));
  assert.equal(resumed.status, 202);
  assert.equal(resumed.data.pending.delivery, 'sent');
  assert.equal((await grace(confirmPath, post({ code: sentCodes.get(email('grace')) }))).status, 200);
  assert.equal((await grace('/api/diagrams')).data.diagrams.length, 0);
  for (const options of [{}, { method: 'DELETE' }, update({ content })]) {
    assert.equal((await grace(path, options)).status, 404);
  }

  assert.equal((await ada('/api/auth/logout', post())).status, 204);
  assert.equal((await ada(path)).status, 401);
  await ada('/api/auth/csrf');
  const wrong = await ada('/api/auth/login', post({ email: email('ada'), password: 'incorrecta' }));
  const unknown = await ada('/api/auth/login', post({ email: email('unknown'), password: 'incorrecta' }));
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.data, unknown.data);
  assert.equal((await ada('/api/auth/login', post({ email: email('ada'), password }))).status, 200);
  assert.deepEqual((await ada(path)).data.content, content);
  assert.equal((await ada(path, { method: 'DELETE' })).status, 204);
  assert.equal((await ada(path)).status, 404);
  await ada('/api/auth/logout', post());
  await grace('/api/auth/logout', post());
});
