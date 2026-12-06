-- ============================================================================
-- DESCRIPTION: Tạo kiểu ENUM notification_type, bảng notifications và các chỉ mục
--              phục vụ module Notifications dùng chung cho STUDENT và LANDLORD.
-- ============================================================================

BEGIN;

DO $$ BEGIN
    CREATE TYPE notification_type AS ENUM (
        'APPOINTMENT',
        'ROOM_APPROVAL',
        'REPORT_UPDATE',
        'SYSTEM_ALERT',
        'CHAT_MESSAGE'
    );
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS notifications (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    content TEXT NOT NULL,
    type notification_type NOT NULL,
    reference_id BIGINT,
    reference_type VARCHAR(50),
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    read_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Tối ưu truy vấn danh sách theo user_id kèm sắp xếp mới nhất trước và phân trang
CREATE INDEX IF NOT EXISTS idx_notifications_user_created
ON notifications (user_id, created_at DESC, id DESC);

-- Partial index tối ưu đếm unread-count và cập nhật read-all theo user_id
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
ON notifications (user_id)
WHERE is_read = FALSE;

-- Giữ tương thích các index cơ bản trong schema.sql
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_is_read ON notifications (is_read);

COMMIT;
