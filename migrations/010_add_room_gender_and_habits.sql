-- Migration 010: Add gender_requirement & lifestyle_tags to rooms and habits to student_preferences (idempotent)
ALTER TABLE rooms
    ADD COLUMN IF NOT EXISTS gender_requirement VARCHAR(20) NOT NULL DEFAULT 'ANY',
    ADD COLUMN IF NOT EXISTS lifestyle_tags TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE student_preferences
    ADD COLUMN IF NOT EXISTS habits TEXT[] NOT NULL DEFAULT '{}';
