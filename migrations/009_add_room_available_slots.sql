-- Migration 009: Add landlord custom viewing time slots to rooms (idempotent)
ALTER TABLE rooms
    ADD COLUMN IF NOT EXISTS available_slots JSONB;
