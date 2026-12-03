import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { HttpError } from './validation.js';

const validityMinutes = 10;
const maxAttempts = 5;
const resendSeconds = 60;
const sendsPerHour = 5;

const challengeColumns = `code_hash AS hash, attempts_left AS attemptsLeft, delivery,
  sends_in_window AS sendsInWindow, window_ends_at AS windowEndsAt,
  CAST(GREATEST(0, CEIL(TIMESTAMPDIFF(MICROSECOND, NOW(3), expires_at) / 1000000)) AS UNSIGNED) AS expiresIn,
  CAST(GREATEST(0, CEIL(TIMESTAMPDIFF(MICROSECOND, NOW(3), retry_at) / 1000000)) AS UNSIGNED) AS resendIn,
  CAST(GREATEST(0, CEIL(TIMESTAMPDIFF(MICROSECOND, NOW(3), window_ends_at) / 1000000)) AS UNSIGNED) AS windowIn`;

const userColumns = 'CAST(id AS CHAR) AS id, name, email, email_verified_at IS NOT NULL AS verified, auth_version AS authVersion';

function resendDelay(challenge) {
  if (challenge?.sendsInWindow >= sendsPerHour) return Math.max(challenge.resendIn, challenge.windowIn);
  return challenge?.resendIn ?? 0;
}

function status(user, challenge) {
  return {
    email: user.email,
    delivery: challenge?.delivery ?? 'idle',
    expiresIn: challenge?.expiresIn ?? 0,
    attemptsLeft: challenge?.attemptsLeft ?? 0,
    retryAfter: resendDelay(challenge)
  };
}

export function createEmailVerification({ pool, secret, sendCode }) {
  function digest(id, purpose, code) {
    const context = purpose === 'registration' ? 'verify' : purpose;
    return createHmac('sha256', secret).update('actiuml:' + context + ':' + id + ':' + code).digest();
  }

  async function transaction(userId, { purpose, expectedVersion }, run) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [[user]] = await conn.execute('SELECT ' + userColumns + ' FROM users WHERE id = ? FOR UPDATE', [userId]);
      if (!user || (purpose === 'registration' && user.verified)
        || (expectedVersion !== undefined && (!user.verified || user.authVersion !== expectedVersion))) {
        throw new HttpError(401, 'Vuelve a iniciar sesión para continuar.');
      }
      const [[challenge]] = await conn.execute(
        'SELECT ' + challengeColumns + ' FROM email_verifications WHERE user_id = ? AND purpose = ?', [userId, purpose]
      );
      const result = await run(conn, user, challenge);
      await conn.commit();
      return result;
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
  }

  function getStatus(userId, { purpose = 'registration', expectedVersion } = {}) {
    return transaction(userId, { purpose, expectedVersion }, (_conn, user, challenge) => status(user, challenge));
  }

  async function requestCode(userId, { reuse = false, purpose = 'registration', expectedVersion } = {}) {
    const scope = { purpose, expectedVersion };
    const prepared = await transaction(userId, scope, async (conn, user, challenge) => {
      const current = status(user, challenge);
      if (current.retryAfter > 0 || (reuse && current.delivery === 'sent' && current.expiresIn > 0 && current.attemptsLeft > 0)) {
        return { current };
      }

      let code;
      let hash;
      do {
        code = String(randomInt(1_000_000)).padStart(6, '0');
        hash = digest(userId, purpose, code);
      } while (challenge?.hash.equals(hash));

      const windowOpen = challenge?.windowIn > 0;
      await conn.execute(
        `REPLACE INTO email_verifications
          (user_id, purpose, code_hash, expires_at, retry_at, window_ends_at, sends_in_window, attempts_left, delivery)
         VALUES (?, ?, ?, TIMESTAMPADD(MINUTE, ?, NOW(3)), TIMESTAMPADD(SECOND, ?, NOW(3)),
          COALESCE(?, TIMESTAMPADD(HOUR, 1, NOW(3))), ?, ?, 'sending')`,
        [userId, purpose, hash, validityMinutes, resendSeconds, windowOpen ? challenge.windowEndsAt : null,
          windowOpen ? challenge.sendsInWindow + 1 : 1, maxAttempts]
      );
      return { email: user.email, code, hash };
    });

    if (prepared.current) return prepared.current;
    let delivery = 'sent';
    try {
      await sendCode(prepared.email, prepared.code, validityMinutes, purpose);
    } catch (error) {
      console.error('Error al enviar código de ActiUML:', error.code ?? error.name);
      delivery = 'failed';
    }
    await pool.execute('UPDATE email_verifications SET delivery = ? WHERE user_id = ? AND purpose = ? AND code_hash = ?',
      [delivery, userId, purpose, prepared.hash]);
    return getStatus(userId, scope);
  }

  async function confirmCode(userId, code, { purpose, expectedVersion }, apply) {
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      throw new HttpError(400, 'Escribe un código de seis dígitos.', { code: 'El código debe tener seis dígitos.' });
    }

    const result = await transaction(userId, { purpose, expectedVersion }, async (conn, user, challenge) => {
      if (!challenge || challenge.delivery === 'failed' || challenge.expiresIn === 0) return { outcome: 'expired' };
      if (challenge.attemptsLeft === 0) return { outcome: 'locked' };
      if (!timingSafeEqual(challenge.hash, digest(userId, purpose, code))) {
        await conn.execute('UPDATE email_verifications SET attempts_left = attempts_left - 1 WHERE user_id = ? AND purpose = ?', [userId, purpose]);
        return { outcome: challenge.attemptsLeft === 1 ? 'locked' : 'incorrect' };
      }
      const updated = await apply(conn, user);
      await conn.execute(
        'UPDATE email_verifications SET attempts_left = 0, expires_at = NOW(3) WHERE user_id = ? AND purpose = ?',
        [userId, purpose]
      );
      return { user: updated };
    });

    if (result.outcome === 'expired') throw new HttpError(400, 'El código ya no está disponible. Solicita uno nuevo.');
    if (result.outcome === 'locked') throw new HttpError(429, 'Se agotaron los intentos. Solicita un código nuevo.');
    if (result.outcome === 'incorrect') throw new HttpError(400, 'El código es incorrecto.', { code: 'Revisa el código que recibiste.' });
    return result.user;
  }

  function verify(userId, code) {
    return confirmCode(userId, code, { purpose: 'registration' }, async (conn, user) => {
      await conn.execute('UPDATE users SET email_verified_at = NOW(3) WHERE id = ?', [userId]);
      return user;
    });
  }

  return { getStatus, requestCode, verify, confirmCode };
}
