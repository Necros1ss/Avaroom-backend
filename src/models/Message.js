const { DataTypes, Model } = require('sequelize');
const { sequelize } = require('../config/database');

/**
 * Model Message - Khớp với bảng messages trong schema.sql
 * Tin nhắn đơn giản (text) giữa sinh viên và chủ trọ trong một conversation.
 */
class Message extends Model {}

Message.init(
  {
    id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true },
    conversation_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: { model: 'conversations', key: 'id' },
      onDelete: 'CASCADE',
    },
    sender_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: { model: 'users', key: 'id' },
      onDelete: 'CASCADE',
    },
    content: {
      type: DataTypes.TEXT,
      allowNull: false,
      validate: {
        notEmpty: { msg: 'Nội dung tin nhắn không được để trống' },
        len: {
          args: [1, 2000],
          msg: 'Nội dung tin nhắn phải từ 1 đến 2000 ký tự',
        },
      },
    },
    is_read: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
  },
  {
    sequelize,
    modelName: 'Message',
    tableName: 'messages',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false,
    indexes: [
      { name: 'idx_messages_conversation', fields: ['conversation_id'] },
      { name: 'idx_messages_created_at', fields: ['created_at'] },
    ],
  }
);

module.exports = Message;