-- Migration 008: Add extracted CCCD fields to landlord_profiles (idempotent)
ALTER TABLE landlord_profiles
    ADD COLUMN IF NOT EXISTS cccd_full_name VARCHAR(150),
    ADD COLUMN IF NOT EXISTS date_of_birth VARCHAR(30),
    ADD COLUMN IF NOT EXISTS gender VARCHAR(20),
    ADD COLUMN IF NOT EXISTS place_of_origin TEXT,
    ADD COLUMN IF NOT EXISTS place_of_residence TEXT,
    ADD COLUMN IF NOT EXISTS issue_date VARCHAR(30),
    ADD COLUMN IF NOT EXISTS issue_place VARCHAR(255);
