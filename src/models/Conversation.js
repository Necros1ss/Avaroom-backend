const { DataTypes, Model } = require('sequelize');
const { sequelize } = require('../config/database');

/**
 * Model Conversation - Khớp với bảng conversations trong schema.sql
 * Mỗi cuộc trò chuyện gắn với một cặp sinh viên <-> chủ trọ (theo từng phòng).
 */
class Conversation extends Model {}

Conversation.init(
  {
    id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true },
    student_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: { model: 'users', key: 'id' },
      onDelete: 'CASCADE',
    },
    landlord_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: { model: 'users', key: 'id' },
      onDelete: 'CASCADE',
    },
    room_id: {
      type: DataTypes.BIGINT,
      allowNull: true,
      references: { model: 'rooms', key: 'id' },
      onDelete: 'SET NULL',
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
    indexes: [
      {
        name: 'uq_conversation_pair',
        unique: true,
        fields: ['student_id', 'landlord_id', 'room_id'],
      },
      { name: 'idx_conversations_student', fields: ['student_id'] },
      { name: 'idx_conversations_landlord', fields: ['landlord_id'] },
    ],
  }
);

module.exports = Conversation;