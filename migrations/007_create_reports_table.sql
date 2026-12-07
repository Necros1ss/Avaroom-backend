-- Migration 007: Idempotent reports table (Google Play user-generated content moderation)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'report_reason') THEN
    CREATE TYPE report_reason AS ENUM (
      'FAKE_POST',
      'SCAM_DEPOSIT',
      'INACCURATE_PHOTOS',
      'INCORRECT_PRICING',
      'HARASSMENT',
      'OTHER'
    );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'report_status') THEN
    CREATE TYPE report_status AS ENUM (
      'PENDING',
      'INVESTIGATING',
      'RESOLVED',
      'DISMISSED'
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS reports (
  id BIGSERIAL PRIMARY KEY,
  reporter_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_room_id BIGINT REFERENCES rooms(id) ON DELETE SET NULL,
  reported_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  reason report_reason NOT NULL,
  description TEXT NOT NULL,
  evidence_images TEXT[] DEFAULT '{}',
  status report_status NOT NULL DEFAULT 'PENDING',
  admin_note TEXT,
  resolved_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports(reporter_id);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status);
