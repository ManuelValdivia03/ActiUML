import express from 'express';
import session from 'express-session';
import bcrypt from 'bcrypt';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { emptyDocument } from '../frontend/js/editor/model.js';
import { HttpError, hasValidContent, readTitle, readCredentials, readAccountEmail, readAccountPassword, readAccountName } from './validation.js';
import { changeAccountPassword } from './password.js';

const frontend = fileURLToPath(new URL('../frontend/', import.meta.url));
const privatePages = fileURLToPath(new URL('./pages/', import.meta.url));
const pdfModule = fileURLToPath(new URL('../node_modules/jspdf/dist/jspdf.umd.min.js', import.meta.url));
const cookieName = 'actiuml.sid';
const invalidReset = () => new HttpError(400, 'El código es incorrecto o ya no está disponible. Solicita uno nuevo si lo necesitas.');
const resetCooldownSeconds = 60;
const profilePurposes = { name: 'profile-name', password: 'profile-password' };
const publicUser = ({ id, name, email }) => ({ id, name, email });
const missingDiagram = () => new HttpError(404, 'Diagrama no encontrado.');
const dummyHash = bcrypt.hashSync(randomBytes(32).toString('hex'), 12);
const sessionCall = (req, method) => new Promise((resolve, reject) => {
  req.session[method](error => error ? reject(error) : resolve());
});

function authLimiter(req, res, next) {
  const now = Date.now();
  const attempts = authLimiter.attempts;
  if (now >= authLimiter.sweepAt) {
    for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
    authLimiter.sweepAt = now + 60_000;
  }
  const prior = attempts.get(req.ip);
  const entry = prior?.until > now ? prior : { count: 0, until: now + 15 * 60_000 };
  if (++entry.count > 30) {
    res.set('Retry-After', String(Math.ceil((entry.until - now) / 1000)));
    return next(new HttpError(429, 'Demasiados intentos. Vuelve a intentarlo más tarde.'));
  }
  attempts.set(req.ip, entry);
  next();
}
authLimiter.attempts = new Map();
authLimiter.sweepAt = 0;

export function createApp({ repository, verification, store, secret, secure = false, origin, trustProxy = false }) {
  const app = express();
  app.disable('x-powered-by');
  if (trustProxy) app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    });
    next();
  });
  const cookie = { httpOnly: true, sameSite: 'lax', secure, path: '/' };
  app.use(session({
    name: cookieName, secret, store, resave: false, saveUninitialized: false,
    cookie: { ...cookie, maxAge: 8 * 60 * 60 * 1000 }
  }));

  async function activeUser(req) {
    const user = req.session.user;
    if (!user) return null;
    return repository.findSessionUser(user.id, user.authVersion ?? 1);
  }

  async function requireUser(req, res, next) {
    const user = await activeUser(req);
    if (!user) return next(new HttpError(401, 'Inicia sesión para continuar.'));
    if (req.get('X-ActiUML-User') && req.get('X-ActiUML-User') !== String(user.id)) {
      return next(new HttpError(401, 'La cuenta activa cambió. Vuelve a iniciar sesión.'));
    }
    req.account = user;
    next();
  }

  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const expectedOrigin = origin ?? (req.protocol + '://' + req.get('host'));
    const expected = req.session.csrf;
    const token = req.get('X-CSRF-Token');
    if ((req.get('origin') && req.get('origin') !== expectedOrigin)
      || !expected || !token || Buffer.byteLength(token) !== expected.length
      || !timingSafeEqual(Buffer.from(expected), Buffer.from(token))) {
      return next(new HttpError(403, 'La verificación de la sesión falló. Inténtalo de nuevo.'));
    }
    next();
  }, express.json({ limit: '2mb' }));

  app.get('/api/auth/csrf', (req, res) => {
    req.session.csrf ??= randomBytes(32).toString('hex');
    res.json({ token: req.session.csrf });
  });

  async function establishSession(req, key, user) {
    await sessionCall(req, 'regenerate');
    req.session[key] = { ...publicUser(user), authVersion: user.authVersion };
    req.session.csrf = randomBytes(32).toString('hex');
    await sessionCall(req, 'save');
  }

  async function authenticate(req, res, user) {
    await establishSession(req, 'user', user);
    res.json({ user: publicUser(user), token: req.session.csrf });
  }

  async function beginVerification(req, res, user, status) {
    await establishSession(req, 'pendingUser', user);
    const pending = await verification.requestCode(user.id, { reuse: true });
    res.status(status).json({ pending, token: req.session.csrf });
  }

  function requirePending(req, res, next) {
    if (!req.session.pendingUser) return next(new HttpError(401, 'Inicia sesión para confirmar tu correo.'));
    next();
  }

  app.post('/api/auth/register', authLimiter, async (req, res) => {
    const { name, email, password } = readCredentials(req.body, true);
    let user;
    try {
      user = await repository.createUser(name, email, await bcrypt.hash(password, 12));
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'El correo ya está registrado.', { email: 'Inicia sesión para continuar con esta cuenta.' });
      throw error;
    }
    await beginVerification(req, res, user, 201);
  });

  app.post('/api/auth/login', authLimiter, async (req, res) => {
    const { email, password } = readCredentials(req.body, false);
    const user = await repository.findUser(email);
    const matches = await bcrypt.compare(password, user?.hash ?? dummyHash);
    if (!matches || !user) throw new HttpError(401, 'El correo o la contraseña son incorrectos.');
    if (!user.verified) return beginVerification(req, res, user, 202);
    await authenticate(req, res, user);
  });

  app.get('/api/auth/verification', requirePending, async (req, res) => {
    res.json(await verification.getStatus(req.session.pendingUser.id));
  });

  app.post('/api/auth/verification/resend', authLimiter, requirePending, async (req, res) => {
    res.json(await verification.requestCode(req.session.pendingUser.id));
  });

  app.post('/api/auth/verification/confirm', authLimiter, requirePending, async (req, res) => {
    const user = await verification.verify(req.session.pendingUser.id, req.body?.code);
    await authenticate(req, res, user);
  });

  app.get('/api/auth/password-reset', (req, res) => {
    const { email = null, requestedAt = 0 } = req.session.passwordReset ?? {};
    const retryAfter = Math.max(0, Math.ceil((requestedAt - Date.now()) / 1000) + resetCooldownSeconds);
    res.json({ email, retryAfter });
  });

  app.post('/api/auth/password-reset/request', authLimiter, async (req, res) => {
    const email = readAccountEmail(req.body?.email);
    req.session.passwordReset = { email, requestedAt: Date.now() };
    await sessionCall(req, 'save');
    res.status(202).json({ email, retryAfter: resetCooldownSeconds });
    void (async () => {
      const user = await repository.findUser(email);
      if (user) await verification.requestCode(user.id, { purpose: 'reset-password' });
    })().catch(error => console.error('Error al solicitar recuperación de ActiUML:', error.code ?? error.name));
  });

  app.post('/api/auth/password-reset/confirm', authLimiter, async (req, res) => {
    const email = readAccountEmail(req.body?.email);
    const password = readAccountPassword(req.body);
    if (req.session.passwordReset?.email !== email) throw invalidReset();
    const user = await repository.findUser(email);
    if (!user) throw invalidReset();
    try {
      await verification.confirmCode(user.id, req.body?.code, { purpose: 'reset-password' },
        (conn, account) => changeAccountPassword(conn, account, password, 'reset-password'));
    } catch (error) {
      if (error instanceof HttpError && [400, 401, 429].includes(error.status)) throw invalidReset();
      throw error;
    }
    if (req.session.user && req.session.user.id !== user.id) {
      delete req.session.passwordReset;
      await sessionCall(req, 'save');
      return res.status(204).end();
    }
    await sessionCall(req, 'destroy');
    res.clearCookie(cookieName, cookie).status(204).end();
  });

  app.get('/api/auth/me', requireUser, (req, res) => res.json({ user: publicUser(req.account) }));
  app.post('/api/auth/logout', requireUser, async (req, res) => {
    await sessionCall(req, 'destroy');
    res.clearCookie(cookieName, cookie).status(204).end();
  });

  function profileScope(req) {
    const action = req.params.action;
    if (!Object.hasOwn(profilePurposes, action)) throw new HttpError(404, 'Cambio de perfil no encontrado.');
    return { purpose: profilePurposes[action], expectedVersion: req.account.authVersion };
  }

  app.post('/api/auth/profile/:action/code', requireUser, authLimiter, async (req, res) => {
    res.json(await verification.requestCode(req.account.id, profileScope(req)));
  });

  app.post('/api/auth/profile/:action/confirm', requireUser, authLimiter, async (req, res) => {
    const scope = profileScope(req);
    const { body, account } = req;
    if (req.params.action === 'name') {
      const name = readAccountName(body?.name);
      const updated = await verification.confirmCode(account.id, body?.code, scope, async (conn, user) => {
        await conn.execute('UPDATE users SET name = ? WHERE id = ?', [name, user.id]);
        return { ...user, name };
      });
      return res.json({ user: publicUser(updated) });
    }
    const password = readAccountPassword(body);
    const updated = await verification.confirmCode(account.id, body?.code, scope,
      (conn, user) => changeAccountPassword(conn, user, password, scope.purpose));
    await authenticate(req, res, updated);
  });

  const diagrams = express.Router();
  diagrams.use(requireUser);

  diagrams.get('/', async (req, res) => {
    if (req.query.q !== undefined && (typeof req.query.q !== 'string' || req.query.q.length > 120)) {
      throw new HttpError(400, 'La búsqueda admite hasta 120 caracteres.');
    }
    const items = await repository.listDiagrams(req.account.id, req.query.q?.trim() ?? '');
    res.json({ diagrams: items });
  });

  diagrams.post('/', async (req, res) => {
    const title = readTitle(req.body?.title);
    const content = req.body?.content === undefined ? emptyDocument() : req.body.content;
    if (!hasValidContent(content)) throw new HttpError(400, 'El contenido del diagrama es inválido.');
    res.status(201).json(await repository.createDiagram(req.account.id, title, content));
  });

  diagrams.get('/:id', async (req, res) => {
    const diagram = await repository.getDiagram(req.account.id, req.params.id);
    if (!diagram) throw missingDiagram();
    res.json(diagram);
  });

  diagrams.patch('/:id', async (req, res) => {
    const { version, title, content } = req.body ?? {};
    if (!Number.isInteger(version) || version < 1 || version >= 4294967295 || (title === undefined && content === undefined)) {
      throw new HttpError(400, 'Indica una versión válida y al menos un cambio.');
    }
    const patch = {};
    if (title !== undefined) patch.title = readTitle(title);
    if (content !== undefined) {
      if (!hasValidContent(content)) throw new HttpError(400, 'El contenido del diagrama es inválido.');
      patch.content = content;
    }
    const owner = req.account.id;
    const id = req.params.id;
    if (await repository.updateDiagram(owner, id, version, patch)) {
      return res.json({ id, version: version + 1 });
    }
    const current = await repository.getDiagram(owner, id);
    if (!current) throw missingDiagram();
    throw new HttpError(409, 'Hay una versión más reciente de este diagrama.');
  });

  diagrams.delete('/:id', async (req, res) => {
    if (!await repository.deleteDiagram(req.account.id, req.params.id)) throw missingDiagram();
    res.status(204).end();
  });

  app.use('/api/diagrams', diagrams);
  app.use('/api', (req, res) => res.status(404).json({ message: 'Ruta no encontrada.' }));
  for (const page of ['dashboard', 'editor', 'profile']) {
    app.get(['/' + page, '/' + page + '.html'], async (req, res) => {
      res.set('Cache-Control', 'no-store');
      if (!await activeUser(req)) return res.redirect('/');
      res.sendFile(page + '.html', { root: privatePages });
    });
  }
  app.get(['/verify', '/verify.html'], async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (await activeUser(req)) return res.redirect('/dashboard');
    if (!req.session.pendingUser) return res.redirect('/');
    res.sendFile('verify.html', { root: privatePages });
  });
  app.get('/vendor/jspdf.js', (req, res) => res.sendFile(pdfModule));
  app.use(express.static(frontend, { index: 'index.html', redirect: false }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error instanceof HttpError ? error.status
      : error.type === 'entity.too.large' ? 413
      : error.type === 'entity.parse.failed' || error instanceof URIError ? 400 : 500;
    if (status === 500) console.error('Error de servidor:', error.code ?? error.name);
    const message = error instanceof HttpError ? error.message
      : ({ 400: 'La solicitud es inválida.', 413: 'El contenido excede el límite de 2 MiB.' })[status]
        ?? 'Ocurrió un error en el servidor.';
    res.status(status).json({ message, fields: error.fields });
  });
  return app;
}
