-- Run after 001_schema.sql. These are the existing simulation records;
-- names, capacities, and service capabilities are fictional.

BEGIN;

INSERT INTO city_settings (id, name, latitude, longitude, radius_m)
VALUES (1, 'New Delhi', 28.6139, 77.209, 6000.0)
ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    latitude = EXCLUDED.latitude,
    longitude = EXCLUDED.longitude,
    radius_m = EXCLUDED.radius_m;

INSERT INTO hospitals
    (id, name, kind, latitude, longitude, node, er_bays, icu_beds, icu_beds_available, daily_walkins, icu_target_occupancy, accepting)
VALUES
    ('H01', 'Aarogya Institute of Medical Sciences', 'tertiary', 28.609582, 77.211837, 53810, 46, 30, 30, 349.2, 0.90, TRUE),
    ('H02', 'Sanjeevani Super-Speciality Hospital', 'tertiary', 28.658849, 77.156150, 36636, 40, 26, 26, 284.1, 0.85, TRUE),
    ('H03', 'Jeevan Jyoti Medical College Hospital', 'tertiary', 28.563193, 77.268780, 13409, 36, 24, 24, 242.4, 0.82, TRUE),
    ('H04', 'Navjeevan General Hospital', 'general', 28.652217, 77.268693, 26844, 26, 14, 14, 191.0, 0.78, TRUE),
    ('H05', 'Arunodaya Medical Centre', 'general', 28.583476, 77.150121, 36719, 24, 12, 12, 152.8, 0.74, TRUE),
    ('H06', 'Dhanvantari General Hospital', 'general', 28.560237, 77.207665, 42515, 22, 12, 12, 150.9, 0.72, TRUE),
    ('H07', 'Suraksha City Hospital', 'general', 28.665601, 77.215131, 13599, 20, 10, 10, 117.6, 0.70, TRUE),
    ('H08', 'Niramaya Multi-Speciality Hospital', 'general', 28.639223, 77.188306, 51750, 24, 16, 16, 158.7, 0.76, TRUE),
    ('H09', 'Prakash Community Hospital', 'community', 28.637060, 77.235843, 41318, 12, 0, 0, 73.5, 0.00, TRUE),
    ('H10', 'Shubham Family Hospital', 'community', 28.593652, 77.181047, 53446, 10, 4, 4, 55.1, 0.60, TRUE),
    ('H11', 'Kalyan Nursing Home', 'community', 28.587790, 77.251436, 47960, 12, 0, 0, 70.5, 0.00, TRUE),
    ('H12', 'Asha Health Centre', 'community', 28.565451, 77.176507, 14228, 10, 6, 6, 51.4, 0.62, TRUE)
ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    kind = EXCLUDED.kind,
    latitude = EXCLUDED.latitude,
    longitude = EXCLUDED.longitude,
    node = EXCLUDED.node,
    er_bays = EXCLUDED.er_bays,
    icu_beds = EXCLUDED.icu_beds,
    icu_beds_available = EXCLUDED.icu_beds_available,
    daily_walkins = EXCLUDED.daily_walkins,
    icu_target_occupancy = EXCLUDED.icu_target_occupancy;

INSERT INTO hospital_capabilities (hospital_id, capability, available)
SELECT seed.hospital_id, caps.capability_name, TRUE
FROM (VALUES
    ('H01', ARRAY['emergency', 'cath_lab', 'stroke_unit', 'trauma_centre', 'neurosurgery', 'obstetrics', 'nicu', 'paediatrics', 'picu', 'burn_unit']),
    ('H02', ARRAY['emergency', 'cath_lab', 'stroke_unit', 'trauma_centre', 'neurosurgery', 'obstetrics', 'nicu', 'paediatrics', 'picu']),
    ('H03', ARRAY['emergency', 'cath_lab', 'stroke_unit', 'trauma_centre', 'neurosurgery', 'obstetrics', 'nicu', 'paediatrics', 'burn_unit']),
    ('H04', ARRAY['emergency', 'cath_lab', 'stroke_unit']),
    ('H05', ARRAY['emergency', 'trauma_centre', 'obstetrics', 'nicu']),
    ('H06', ARRAY['emergency', 'cath_lab', 'paediatrics']),
    ('H07', ARRAY['emergency', 'stroke_unit', 'trauma_centre']),
    ('H08', ARRAY['emergency', 'cath_lab', 'obstetrics', 'paediatrics']),
    ('H09', ARRAY['emergency']),
    ('H10', ARRAY['emergency', 'obstetrics']),
    ('H11', ARRAY['emergency', 'paediatrics']),
    ('H12', ARRAY['emergency'])
) AS seed(hospital_id, capabilities)
CROSS JOIN LATERAL unnest(seed.capabilities) AS caps(capability_name)
ON CONFLICT (hospital_id, capability) DO NOTHING;

COMMIT;
