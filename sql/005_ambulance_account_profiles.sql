-- Run after sql/004_ambulance_fleet.sql.
-- An ambulance registration number can belong to only one crew account.

BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS uq_ambulances_registration_no_ci
    ON ambulances (upper(registration_no));

ALTER TABLE ambulance_profiles RENAME TO ambulance_profiles_legacy;

CREATE TABLE ambulance_profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    ambulance_id VARCHAR(16) NOT NULL UNIQUE REFERENCES ambulances(id) ON DELETE CASCADE,
    email VARCHAR(320) NOT NULL,
    username VARCHAR(80) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'available'
        CHECK (status IN ('available', 'on_duty', 'maintenance')),
    notes VARCHAR(500) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Preserve profiles whose previous resource ID matches a real fleet record.
-- If multiple old accounts reference one vehicle, retain the oldest account only.
INSERT INTO ambulance_profiles (user_id, ambulance_id, email, username, status, notes)
SELECT DISTINCT ON (ambulance.id)
       account.id,
       ambulance.id,
       account.email,
       account.username,
       COALESCE(legacy.status, 'available'),
       COALESCE(legacy.notes, '')
FROM users AS account
JOIN ambulances AS ambulance
  ON upper(account.resource_id) = upper(ambulance.id)
  OR upper(account.resource_id) = upper(ambulance.registration_no)
LEFT JOIN ambulance_profiles_legacy AS legacy
  ON legacy.resource_id = account.resource_id
WHERE account.role = 'ambulance'
ORDER BY ambulance.id, account.id;

UPDATE users AS account
SET resource_id = profile.ambulance_id
FROM ambulance_profiles AS profile
WHERE profile.user_id = account.id;

-- Keep the prior profile table as a migration archive so unmatched legacy IDs
-- and their notes are not discarded.

COMMIT;
