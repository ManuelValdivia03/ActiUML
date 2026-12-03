import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout } from 'node:timers/promises';
import http from 'node:http';
import bcrypt from 'bcrypt';
import expressSession from 'express-session';
import mysqlSession from 'express-mysql-session';
import mysql from 'mysql2/promise';
import { createApp } from '../backend/app.js';
import { mysqlRepository } from '../backend/repository.js';
import { createEmailVerification } from '../backend/email-verification.js';
import { client } from './support/http-client.js';

const mail = (email, purpose) => email + ':' + purpose;
const auth = '/api/auth';
const post = body => ({ method: 'POST', body });

async function receivedCode(sentCodes, email, purpose) {
  const key = mail(email, purpose);
  for (let attempt = 0; attempt < 50; attempt++) {
    if (sentCodes.has(key)) return sentCodes.get(key);
    await setTimeout(20);
  }
  assert.fail('El código de prueba no llegó: ' + purpose);
}

test('recuperación, perfil, códigos por operación y revocación de sesiones en MySQL', {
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

  const marker = randomUUID();
  const email = 'perfil-' + marker + '@example.com';
  const pendingEmail = 'pendiente-' + marker + '@example.com';
  const unknownEmail = 'desconocido-' + marker + '@example.com';
  const firstPassword = 'Clave de perfil 1';
  const secondPassword = 'Clave de perfil 2';
  const recoveredPassword = 'Clave de perfil 3';
  const sentCodes = new Map();

  const secret = randomBytes(32).toString('hex');
  const verification = createEmailVerification({
    pool, secret,
    async sendCode(address, code, _minutes, purpose) {
      sentCodes.set(mail(address, purpose), code);
    }
  });
  const server = http.createServer(createApp({ repository: mysqlRepository(pool), verification, store, secret }));
  server.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    try {
      await pool.execute('DELETE FROM users WHERE email IN (?, ?)', [email, pendingEmail]);
    } finally {
      await store.close();
      await pool.end();
    }
  });
  await once(server, 'listening');
  const hash = await bcrypt.hash(firstPassword, 12);
  await pool.execute(
    "INSERT INTO users (name, email, password_hash, email_verified_at) VALUES ('Cuenta inicial', ?, ?, NOW(3)), ('Cuenta pendiente', ?, ?, NULL)",
    [email, hash, pendingEmail, hash]
  );

  const origin = 'http://127.0.0.1:' + server.address().port;
  const owner = client(origin);
  const oldSession = client(origin);
  const recovery = client(origin);
  const unknown = client(origin);
  for (const actor of [owner, oldSession, recovery, unknown]) await actor(auth + '/csrf');

  assert.equal((await recovery('/profile')).status, 302);
  assert.equal((await recovery(auth + '/profile/name', { method: 'PATCH', body: { name: 'Sin sesión' } })).status, 401);
  for (const actor of [owner, oldSession]) {
    assert.equal((await actor(auth + '/login', post({ email, password: firstPassword }))).status, 200);
  }
  assert.equal((await owner('/profile')).status, 200);

  const nameRoute = auth + '/profile/name';
  const passwordRoute = auth + '/profile/password';
  const rename = name => ({ method: 'PATCH', body: { name } });
  assert.equal((await owner(nameRoute, rename('   '))).status, 400);
  assert.equal((await owner(nameRoute, { ...rename('Sin permiso'), csrf: false })).status, 403);
  assert.equal((await owner(nameRoute, rename(' Nombre actualizado '))).data.user.name, 'Nombre actualizado');
  assert.equal((await owner(nameRoute, rename('Nombre actualizado'))).status, 200);
  assert.equal((await oldSession(auth + '/me')).data.user.name, 'Nombre actualizado');
  assert.equal((await owner(nameRoute + '/code', post())).status, 404);
  assert.equal(sentCodes.size, 0);

  assert.equal((await owner(passwordRoute + '/code', post())).data.delivery, 'sent');
  const passwordCode = sentCodes.get(mail(email, 'profile-password'));
  const passwordInput = { password: secondPassword, confirmation: secondPassword };
  const incorrectProfileCode = passwordCode === '000000' ? '000001' : '000000';
  assert.equal((await owner(passwordRoute + '/confirm', post({ ...passwordInput, code: incorrectProfileCode }))).status, 400);
  assert.equal((await owner(passwordRoute + '/confirm', post({ ...passwordInput, code: passwordCode }))).status, 200);
  assert.equal((await owner(auth + '/me')).status, 200);
  assert.equal((await oldSession(auth + '/me')).status, 401);
  assert.equal((await oldSession('/api/diagrams')).status, 401);

  const resetRoute = auth + '/password-reset';
  for (const [actor, address] of [[recovery, email], [unknown, unknownEmail]]) {
    const request = await actor(resetRoute + '/request', post({ email: address }));
    assert.equal(request.status, 202);
    assert.deepEqual(Object.keys(request.data).sort(), ['email', 'retryAfter']);
    const state = await actor(resetRoute);
    assert.equal(state.data.email, address);
    assert.ok(state.data.retryAfter > 0 && state.data.retryAfter <= 60);
  }
  const recoveryInput = { password: recoveredPassword, confirmation: recoveredPassword };
  const absent = await unknown(resetRoute + '/confirm', post({ ...recoveryInput, email: unknownEmail, code: '000000' }));
  assert.equal(absent.status, 400);
  const code = await receivedCode(sentCodes, email, 'reset-password');
  const wrongCode = code === '000000' ? '000001' : '000000';
  const wrong = await recovery(resetRoute + '/confirm', post({ ...recoveryInput, email, code: wrongCode }));
  assert.equal(wrong.status, 400);
  assert.deepEqual(wrong.data, absent.data);
  assert.equal((await recovery(resetRoute + '/confirm', post({ ...recoveryInput, email, code }))).status, 204);
  assert.equal((await recovery(auth + '/me')).status, 401);
  assert.equal((await owner(auth + '/me')).status, 401);
  assert.equal((await owner('/profile')).status, 302);

  await recovery(auth + '/csrf');
  assert.equal((await recovery(resetRoute + '/request', post({ email }))).status, 202);
  assert.equal((await recovery(resetRoute + '/confirm', post({ ...recoveryInput, email, code }))).status, 400);
  assert.equal((await recovery(auth + '/login', post({ email, password: secondPassword }))).status, 401);
  assert.equal((await recovery(auth + '/login', post({ email, password: recoveredPassword }))).status, 200);

  assert.equal((await unknown(resetRoute + '/request', post({ email: pendingEmail }))).status, 202);
  const pendingCode = await receivedCode(sentCodes, pendingEmail, 'reset-password');
  const pendingRecovery = { ...recoveryInput, email: pendingEmail, code: pendingCode };
  assert.equal((await unknown(resetRoute + '/confirm', post(pendingRecovery))).status, 204);
  await unknown(auth + '/csrf');
  assert.equal((await unknown(auth + '/login', post({ email: pendingEmail, password: recoveredPassword }))).status, 200);
});
