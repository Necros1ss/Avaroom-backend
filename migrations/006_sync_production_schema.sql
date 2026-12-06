-- Migration 005: Đồng bộ enum notification_type và bổ sung các cột cho roommate_posts
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'notification_type') THEN
    ALTER TYPE notification_type ADD VALUE IF NOT EXISTS 'REVIEW';
    ALTER TYPE notification_type ADD VALUE IF NOT EXISTS 'SYSTEM';
  END IF;
END $$;

ALTER TABLE roommate_posts
  ADD COLUMN IF NOT EXISTS needed_count INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS price_per_person DECIMAL(12, 2),
  ADD COLUMN IF NOT EXISTS lifestyle_tags TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS move_in_date DATE,
  ADD COLUMN IF NOT EXISTS interested_count INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_roommate_posts_room ON roommate_posts(room_id);
CREATE INDEX IF NOT EXISTS idx_roommate_posts_status ON roommate_posts(status);
