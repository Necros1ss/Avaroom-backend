const { DataTypes, Model } = require('sequelize');
const { sequelize } = require('../config/database');

class RoomView extends Model {}

RoomView.init(
  {
    id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true },
    room_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: { model: 'rooms', key: 'id' },
      onDelete: 'CASCADE',
    },
    user_id: {
      type: DataTypes.BIGINT,
      allowNull: true,
      references: { model: 'users', key: 'id' },
      onDelete: 'SET NULL',
    },
    ip_address: { type: DataTypes.STRING(50), allowNull: true },
    viewed_at: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  {
    sequelize,
    modelName: 'RoomView',
    tableName: 'room_views',
    timestamps: false,
  }
);

module.exports = RoomView;
