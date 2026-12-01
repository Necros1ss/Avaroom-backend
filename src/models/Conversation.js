const { DataTypes, Model } = require('sequelize');
const { sequelize } = require('../config/database');

/**
 * Model Conversation - Quản lý cuộc trò chuyện giữa Sinh viên và Chủ trọ
 * Hỗ trợ 2 hình thức:
 * 1. Cuộc trò chuyện gắn với phòng trọ cụ thể (room_id NOT NULL)
 * 2. Cuộc trò chuyện trực tiếp từ hồ sơ chủ trọ (room_id IS NULL)
 */
class Conversation extends Model {}

Conversation.init(
  {
    id: {
      type: DataTypes.BIGINT,
      autoIncrement: true,
      primaryKey: true,
    },
    student_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: {
        model: 'users',
        key: 'id',
      },
      onDelete: 'CASCADE',
    },
    landlord_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: {
        model: 'users',
        key: 'id',
      },
      onDelete: 'CASCADE',
    },
    room_id: {
      type: DataTypes.BIGINT,
      allowNull: true,
      references: {
        model: 'rooms',
        key: 'id',
      },
      onDelete: 'RESTRICT', // Bảo toàn ngữ cảnh hội thoại, tránh biến đổi ngoài ý muốn thành direct chat
    },
    last_message_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    sequelize,
    modelName: 'Conversation',
    tableName: 'conversations',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  }
);

module.exports = Conversation;
