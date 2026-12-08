-- Run after sql/005_ambulance_account_profiles.sql.
-- Add onboard glucose testing so patient measurements can inform vehicle matching.

INSERT INTO ambulance_inventory (ambulance_id, item_name, quantity, unit, available)
SELECT ambulance.id, 'Glucose meter', 1, 'device', TRUE
FROM ambulances AS ambulance
ON CONFLICT (ambulance_id, item_name) DO NOTHING;
ACTION