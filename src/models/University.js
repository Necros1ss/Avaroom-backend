const { DataTypes, Model } = require('sequelize');
const { sequelize } = require('../config/database');

class University extends Model {}

University.init(
  {
    id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true },
    name: { type: DataTypes.STRING(255), allowNull: false },
    short_name: { type: DataTypes.STRING(50), allowNull: false },
    campus_name: { type: DataTypes.STRING(150), allowNull: true },
    address: { type: DataTypes.STRING(300), allowNull: false },
    latitude: { type: DataTypes.DOUBLE, allowNull: false },
    longitude: { type: DataTypes.DOUBLE, allowNull: false },
  },
  {
    sequelize,
    modelName: 'University',
    tableName: 'universities',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false,
  }
);

module.exports = University;
