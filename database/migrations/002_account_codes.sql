USE actiuml;

-- Existing sessions use version 1. Each password change advances the version.
SET @add_auth_version = IF(
  EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'auth_version'
  ),
  'DO 0',
  'ALTER TABLE users ADD COLUMN auth_version INT UNSIGNED NOT NULL DEFAULT 1'
);
PREPARE add_auth_version FROM @add_auth_version;
EXECUTE add_auth_version;
DEALLOCATE PREPARE add_auth_version;

-- Keep pending registration codes under their original purpose.
SET @scope_email_codes = IF(
  EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'email_verifications' AND COLUMN_NAME = 'purpose'
  ),
  'DO 0',
  'ALTER TABLE email_verifications ADD COLUMN purpose ENUM(''registration'', ''reset-password'', ''profile-name'', ''profile-password'') NOT NULL DEFAULT ''registration'', DROP PRIMARY KEY, ADD PRIMARY KEY (user_id, purpose)'
);
PREPARE scope_email_codes FROM @scope_email_codes;
EXECUTE scope_email_codes;
DEALLOCATE PREPARE scope_email_codes;
