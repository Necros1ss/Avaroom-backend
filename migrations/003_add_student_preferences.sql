-- Migration 003: Bảng lưu nhu cầu tìm phòng & ở ghép của sinh viên (phục vụ AI Recommendation)
CREATE TABLE IF NOT EXISTS student_preferences (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    budget_min DECIMAL(12, 2),
    budget_max DECIMAL(12, 2),
    preferred_districts TEXT[] DEFAULT '{}',
    preferred_room_types TEXT[] DEFAULT '{}',
    desired_amenities TEXT[] DEFAULT '{}',
    max_distance_km DOUBLE PRECISION NOT NULL DEFAULT 5.0,
    need_roommate BOOLEAN NOT NULL DEFAULT FALSE,
    preferred_roommate_gender VARCHAR(20) NOT NULL DEFAULT 'ANY',
    sleep_schedule VARCHAR(20),
    smoking BOOLEAN NOT NULL DEFAULT FALSE,
    pets BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_student_preferences_user ON student_preferences(user_id);
CREATE INDEX IF NOT EXISTS idx_room_views_user_room_time ON room_views(user_id, room_id, viewed_at DESC);
