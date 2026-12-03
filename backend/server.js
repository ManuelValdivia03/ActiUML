import expressSession from 'express-session';
import mysqlSession from 'express-mysql-session';
import mysql from 'mysql2/promise';
import { createApp } from './app.js';
import { mysqlRepository } from './repository.js';
import { createEmailVerification } from './email-verification.js';
import { createGmailMailer } from './mailer.js';

const env = process.env;
const secure = env.NODE_ENV === 'production';
if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32 || env.SESSION_SECRET.startsWith('CAMBIA_')) {
  throw new Error('Define SESSION_SECRET con al menos 32 caracteres aleatorios.');
}
if (secure && !/^https:\/\/[^/]+$/.test(env.APP_ORIGIN ?? '')) {
  throw new Error('Define APP_ORIGIN con el origen HTTPS de producción.');
}

const pool = mysql.createPool({
  host: env.DB_HOST ?? '127.0.0.1',
  port: Number(env.DB_PORT ?? 3306),
  user: env.DB_USER ?? 'actiuml',
  password: env.DB_PASSWORD,
  database: env.DB_NAME ?? 'actiuml',
  charset: 'utf8mb4',
  timezone: 'Z',
  connectionLimit: 10
});
const MySQLStore = mysqlSession(expressSession);
try {
  await pool.query('SELECT email_verified_at, auth_version FROM users LIMIT 1');
  await pool.query('SELECT 1 FROM diagrams LIMIT 1');
  await pool.query('SELECT 1 FROM sessions LIMIT 1');
  await pool.query('SELECT purpose FROM email_verifications LIMIT 1');
} catch (error) {
  await pool.end();
  throw new Error('No se pudo iniciar MySQL. Revisa .env y aplica el esquema o la migración descrita en README.md. Código: ' + error.code);
}

const store = new MySQLStore({ createDatabaseTable: false, endConnectionOnClose: false }, pool);
await store.onReady();
const verification = createEmailVerification({
  pool, secret: env.SESSION_SECRET,
  sendCode: createGmailMailer({ user: env.GMAIL_USER, appPassword: env.GMAIL_APP_PASSWORD })
});
const app = createApp({
  repository: mysqlRepository(pool), verification, store, secret: env.SESSION_SECRET,
  secure, origin: env.APP_ORIGIN, trustProxy: env.TRUST_PROXY === '1'
});
const port = Number(env.PORT ?? 3000);
let server;

function shutdown() {
  server.close(async () => {
    await store.close();
    await pool.end();
  });
}
server = app.listen(port, env.HOST ?? '127.0.0.1', () => {
  console.log('ActiUML disponible en ' + (env.APP_ORIGIN ?? 'http://localhost:' + port));
});
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
