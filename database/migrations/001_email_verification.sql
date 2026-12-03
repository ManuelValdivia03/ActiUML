USE actiuml;

-- The first ALTER marks the rows present at upgrade time. On reruns, the
-- column already exists, so pending accounts keep their NULL timestamp.
SET @add_email_verification = IF(
  EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'email_verified_at'
  ),
  'DO 0',
  'ALTER TABLE users ADD COLUMN email_verified_at DATETIME(3) NULL DEFAULT CURRENT_TIMESTAMP(3)'
);
PREPARE add_email_verification FROM @add_email_verification;
EXECUTE add_email_verification;
DEALLOCATE PREPARE add_email_verification;

ALTER TABLE users ALTER COLUMN email_verified_at SET DEFAULT NULL;

CREATE TABLE IF NOT EXISTS email_verifications (
  user_id BIGINT UNSIGNED PRIMARY KEY,
  code_hash BINARY(32) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  retry_at DATETIME(3) NOT NULL,
  window_ends_at DATETIME(3) NOT NULL,
  sends_in_window TINYINT UNSIGNED NOT NULL,
  attempts_left TINYINT UNSIGNED NOT NULL,
  delivery ENUM('sending', 'sent', 'failed') NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;
