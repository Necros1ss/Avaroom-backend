-- Migration 004: Thêm cột is_delivered cho messages và partial index tối ưu truy vấn tin chưa nhận
BEGIN;

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS is_delivered BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_messages_undelivered
  ON messages (conversation_id, is_delivered)
  WHERE is_delivered = FALSE;

COMMIT;
