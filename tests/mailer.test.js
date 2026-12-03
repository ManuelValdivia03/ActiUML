import test from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import { createGmailMailer } from '../backend/mailer.js';

test('envía el código por Gmail SMTP con TLS y contraseña de aplicación', async t => {
  let delivered;
  const createTransport = t.mock.method(nodemailer, 'createTransport', () => ({
    async sendMail(message) {
      delivered = message;
      return { accepted: [message.to.address] };
    }
  }));
  const mailer = createGmailMailer({ user: 'actiuml@example.com', appPassword: 'abcd efgh ijkl mnop' });
  await mailer('test@example.com', '010234', 10);
  const [transport] = createTransport.mock.calls[0].arguments;
  assert.equal(transport.host, 'smtp.gmail.com');
  assert.equal(transport.port, 465);
  assert.equal(transport.secure, true);
  assert.equal(transport.auth.pass, 'abcdefghijklmnop');
  assert.equal(delivered.to.address, 'test@example.com');
  assert.equal(delivered.from.address, 'actiuml@example.com');
  assert.match(delivered.text, /\b010234\b/);
  assert.match(delivered.text, /10 minutos/);
});

test('un SMTP sin credenciales informa el fallo de entrega', async () => {
  const mailer = createGmailMailer({});
  await assert.rejects(mailer('test@example.com', '012345', 10), { code: 'SMTP_NOT_CONFIGURED' });
});
