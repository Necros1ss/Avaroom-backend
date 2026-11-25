-- ============================================================================
-- MIGRATION: 001_create_chat_tables.sql
-- DESCRIPTION: Tạo cấu trúc bảng conversations, messages, các chỉ mục truy vấn
--              và partial unique indexes phục vụ hệ thống Chat dùng chung.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- PHẦN 1: MIGRATION UP (ÁP DỤNG THAY ĐỔI SCHEMA)
-- ----------------------------------------------------------------------------
BEGIN;

-- 1. TẠO BẢNG CONVERSATIONS (Cuộc trò chuyện giữa Sinh viên và Chủ trọ)
CREATE TABLE IF NOT EXISTS conversations (
    id BIGSERIAL PRIMARY KEY,
    student_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    landlord_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    room_id BIGINT REFERENCES rooms(id) ON DELETE RESTRICT,
    last_message_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 2. TẠO BẢNG MESSAGES (Tin nhắn thuộc cuộc trò chuyện)
CREATE TABLE IF NOT EXISTS messages (
    id BIGSERIAL PRIMARY KEY,
    conversation_id BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    sender_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 3. CHỈ MỤC TỐI ƯU HÓA TRUY VẤN (QUERY PERFORMANCE INDEXES)
-- Tối ưu hóa truy vấn danh sách hội thoại của Sinh viên sắp xếp theo hoạt động gần nhất
CREATE INDEX IF NOT EXISTS idx_conversations_student_lastmsg 
ON conversations (student_id, last_message_at DESC);

-- Tối ưu hóa truy vấn danh sách hội thoại của Chủ trọ sắp xếp theo hoạt động gần nhất
CREATE INDEX IF NOT EXISTS idx_conversations_landlord_lastmsg 
ON conversations (landlord_id, last_message_at DESC);

-- Tối ưu hóa tải lịch sử tin nhắn theo thứ tự thời gian đảo ngược (phục vụ phân trang)
CREATE INDEX IF NOT EXISTS idx_messages_conv_created 
ON messages (conversation_id, created_at DESC);

-- Tối ưu hóa truy vấn đếm số tin nhắn chưa đọc (Partial index chỉ index tin chưa đọc)
CREATE INDEX IF NOT EXISTS idx_messages_unread 
ON messages (conversation_id, is_read) 
WHERE is_read = FALSE;

-- 4. PARTIAL UNIQUE INDEXES (CHỐNG TRÙNG LẶP HỘI THOẠI)
-- Quy tắc 1: Hội thoại gắn với phòng trọ (room_id NOT NULL)
-- Đảm bảo chỉ có DUY NHẤT 1 cuộc trò chuyện giữa 1 Sinh viên và 1 Chủ trọ cho 1 Phòng trọ cụ thể.
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_conv_with_room 
ON conversations (student_id, landlord_id, room_id) 
WHERE room_id IS NOT NULL;

-- Quy tắc 2: Hội thoại trực tiếp từ hồ sơ (room_id IS NULL)
-- Đảm bảo chỉ có DUY NHẤT 1 cuộc trò chuyện trực tiếp giữa 1 Sinh viên và 1 Chủ trọ.
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_conv_without_room 
ON conversations (student_id, landlord_id) 
WHERE room_id IS NULL;

COMMIT;

-- ----------------------------------------------------------------------------
-- PHẦN 2: MIGRATION DOWN (ROLLBACK - CHỈ CHẠY KHI CẦN HỦY BỎ)
-- ----------------------------------------------------------------------------
-- BEGIN;
-- DROP INDEX IF EXISTS idx_unique_conv_without_room;
-- DROP INDEX IF EXISTS idx_unique_conv_with_room;
-- DROP INDEX IF EXISTS idx_messages_unread;
-- DROP INDEX IF EXISTS idx_messages_conv_created;
-- DROP INDEX IF EXISTS idx_conversations_landlord_lastmsg;
-- DROP INDEX IF EXISTS idx_conversations_student_lastmsg;
-- DROP TABLE IF EXISTS messages;
-- DROP TABLE IF EXISTS conversations;
-- COMMIT;
