-- Thêm cột hỗ trợ gửi ảnh/video trong bảng messages
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS message_type VARCHAR(20) NOT NULL DEFAULT 'TEXT',
  ADD COLUMN IF NOT EXISTS media_url TEXT;
