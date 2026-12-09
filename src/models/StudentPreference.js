const { DataTypes, Model } = require('sequelize');
const { sequelize } = require('../config/database');

class StudentPreference extends Model {}

StudentPreference.init(
  {
    id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true },
    user_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      unique: true,
      references: { model: 'users', key: 'id' },
      onDelete: 'CASCADE',
    },
    budget_min: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    budget_max: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    preferred_districts: { type: DataTypes.ARRAY(DataTypes.TEXT), defaultValue: [] },
    preferred_room_types: { type: DataTypes.ARRAY(DataTypes.TEXT), defaultValue: [] },
    desired_amenities: { type: DataTypes.ARRAY(DataTypes.TEXT), defaultValue: [] },
    max_distance_km: { type: DataTypes.DOUBLE, allowNull: false, defaultValue: 5.0 },
    need_roommate: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    preferred_roommate_gender: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'ANY' },
    sleep_schedule: { type: DataTypes.STRING(20), allowNull: true },
    smoking: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    pets: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    habits: { type: DataTypes.ARRAY(DataTypes.TEXT), allowNull: false, defaultValue: [] },
  },
  {
    sequelize,
    modelName: 'StudentPreference',
    tableName: 'student_preferences',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  }
);

module.exports = StudentPreference;
