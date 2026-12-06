const { DataTypes, Model } = require('sequelize');
const { sequelize } = require('../config/database');

class DeviceToken extends Model {}

DeviceToken.init(
  {
    id: {
      type: DataTypes.BIGINT,
      autoIncrement: true,
      primaryKey: true,
    },
    user_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: { model: 'users', key: 'id' },
      onDelete: 'CASCADE',
    },
    fcm_token: {
      type: DataTypes.STRING(500),
      allowNull: false,
      unique: true,
    },
    platform: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'ANDROID',
      field: 'device_type',
    },
  },
  {
    sequelize,
    modelName: 'DeviceToken',
    tableName: 'device_tokens',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false,
    indexes: [{ fields: ['user_id'] }],
  }
);

module.exports = DeviceToken;
