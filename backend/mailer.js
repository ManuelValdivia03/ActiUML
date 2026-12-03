import nodemailer from 'nodemailer';
import { canSendEmail } from './validation.js';

const messages = {
  registration: ['Tu código de verificación de ActiUML', 'confirmar el correo de tu cuenta'],
  'reset-password': ['Recupera tu contraseña de ActiUML', 'restablecer tu contraseña'],
  'profile-name': ['Confirma el cambio de nombre en ActiUML', 'cambiar el nombre de tu perfil'],
  'profile-password': ['Confirma el cambio de contraseña en ActiUML', 'cambiar tu contraseña desde el perfil']
};

export function createGmailMailer({ user, appPassword }) {
  const password = appPassword?.replace(/\s/g, '');
  const transport = user && password && nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user, pass: password },
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000
  });

  return async function sendCode(email, code, minutes, purpose = 'registration') {
    if (!transport) {
      const error = new Error('Configura GMAIL_USER y GMAIL_APP_PASSWORD.');
      error.code = 'SMTP_NOT_CONFIGURED';
      throw error;
    }
    if (!canSendEmail(email)) throw new Error('El correo de destino es inválido.');
    const [subject, action] = messages[purpose];
    const result = await transport.sendMail({
      from: { name: 'ActiUML', address: user },
      to: { address: email },
      subject,
      text: [
        'Tu código de ActiUML para ' + action + ' es:',
        '',
        code,
        '',
        'El código vence en ' + minutes + ' minutos y solo se puede usar una vez.',
        'Si no solicitaste este código, puedes ignorar el correo.'
      ].join('\n')
    });
    if (!result.accepted.length) throw new Error('El servidor SMTP no aceptó el destinatario.');
  };
}
