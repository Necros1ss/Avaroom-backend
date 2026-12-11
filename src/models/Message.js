const { DataTypes, Model } = require('sequelize');
const { sequelize } = require('../config/database');

/*
 * Tin nhắn là bất biến (immutable), chỉ tạo và đọc, không có updated_at
 */
class Message extends Model {}

Message.init(
  {
    id: {
      type: DataTypes.BIGINT,
      autoIncrement: true,
      primaryKey: true,
    },
    conversation_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: {
        model: 'conversations',
        key: 'id',
      },
      onDelete: 'CASCADE',
    },
    sender_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: {
        model: 'users',
        key: 'id',
      },
      onDelete: 'CASCADE',
    },
    content: {
      type: DataTypes.TEXT,
      allowNull: false,
      defaultValue: '',
    },
    message_type: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'TEXT',
    },
    media_url: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    is_delivered: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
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
    updatedAt: false, // Tin nhắn không có updated_at
  }
);

module.exports = Message;
