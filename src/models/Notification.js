const { DataTypes, Model } = require('sequelize');
const { sequelize } = require('../config/database');

const NOTIFICATION_TYPES = [
  'APPOINTMENT',
  'ROOM_APPROVAL',
  'REPORT_UPDATE',
  'SYSTEM_ALERT',
  'CHAT_MESSAGE',
  'REVIEW',
  'SYSTEM',
];

/**
 * Model Notification - khớp với bảng notifications trong schema.sql
 */
class Notification extends Model {}

Notification.init(
  {
    id: {
      type: DataTypes.BIGINT,
      autoIncrement: true,
      primaryKey: true,
    },
    user_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: {
        model: 'users',
        key: 'id',
      },
      onDelete: 'CASCADE',
    },
    title: {
      type: DataTypes.STRING(200),
      allowNull: false,
    },
    content: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    type: {
      type: DataTypes.ENUM(...NOTIFICATION_TYPES),
      allowNull: false,
    },
    reference_id: {
      type: DataTypes.BIGINT,
      allowNull: true,
    },
    reference_type: {
      type: DataTypes.STRING(50),
      allowNull: true,
    },
    is_read: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    read_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    sequelize,
    modelName: 'Notification',
    tableName: 'notifications',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false,
  }
);

Notification.NOTIFICATION_TYPES = NOTIFICATION_TYPES;

module.exports = Notification;
