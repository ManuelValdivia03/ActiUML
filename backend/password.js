import bcrypt from 'bcrypt';

export async function changeAccountPassword(conn, user, password, confirmedPurpose) {
  const hash = await bcrypt.hash(password, 12);
  await conn.execute(
    `UPDATE users SET password_hash = ?, auth_version = auth_version + 1,
      email_verified_at = COALESCE(email_verified_at, NOW(3)) WHERE id = ?`,
    [hash, user.id]
  );
  await conn.execute(
    'UPDATE email_verifications SET attempts_left = 0, expires_at = NOW(3) WHERE user_id = ? AND purpose <> ?',
    [user.id, confirmedPurpose]
  );
  return { ...user, authVersion: user.authVersion + 1 };
}
