import nodemailer from 'nodemailer';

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

  return async function sendCode(email, code, minutes) {
    if (!transport) {
      const error = new Error('Configura GMAIL_USER y GMAIL_APP_PASSWORD.');
      error.code = 'SMTP_NOT_CONFIGURED';
      throw error;
    }
    const result = await transport.sendMail({
      from: { name: 'ActiUML', address: user },
      to: { address: email },
      subject: 'Tu código de verificación de ActiUML',
      text: [
        'Tu código para confirmar el correo de tu cuenta ActiUML es:',
        '',
        code,
        '',
        'El código vence en ' + minutes + ' minutos y solo se puede usar una vez.',
        'Si no creaste esta cuenta, puedes ignorar este correo.'
      ].join('\n')
    });
    if (!result.accepted.length) throw new Error('El servidor SMTP no aceptó el destinatario.');
  };
}
