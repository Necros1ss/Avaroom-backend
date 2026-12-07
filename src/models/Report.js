const { DataTypes, Model } = require('sequelize');
const { sequelize } = require('../config/database');

const REPORT_REASONS = [
  'FAKE_POST',
  'SCAM_DEPOSIT',
  'INACCURATE_PHOTOS',
  'INCORRECT_PRICING',
  'HARASSMENT',
  'OTHER',
];

const REPORT_STATUSES = [
  'PENDING',
  'INVESTIGATING',
  'RESOLVED',
  'DISMISSED',
];

class Report extends Model {}

Report.init(
  {
    id: {
      type: DataTypes.BIGINT,
      autoIncrement: true,
      primaryKey: true,
    },
    reporter_id: {
      type: DataTypes.BIGINT,
      allowNull: false,
      references: { model: 'users', key: 'id' },
      onDelete: 'CASCADE',
    },
    reported_room_id: {
      type: DataTypes.BIGINT,
      allowNull: true,
      references: { model: 'rooms', key: 'id' },
      onDelete: 'SET NULL',
    },
    reported_user_id: {
      type: DataTypes.BIGINT,
      allowNull: true,
      references: { model: 'users', key: 'id' },
      onDelete: 'SET NULL',
    },
    reason: {
      type: DataTypes.ENUM(...REPORT_REASONS),
      allowNull: false,
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    evidence_images: {
      type: DataTypes.ARRAY(DataTypes.TEXT),
      defaultValue: [],
    },
    status: {
      type: DataTypes.ENUM(...REPORT_STATUSES),
      allowNull: false,
      defaultValue: 'PENDING',
    },
    admin_note: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    resolved_by: {
      type: DataTypes.BIGINT,
      allowNull: true,
      references: { model: 'users', key: 'id' },
      onDelete: 'SET NULL',
    },
    resolved_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    sequelize,
    modelName: 'Report',
    tableName: 'reports',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false,
  }
);

Report.REPORT_REASONS = REPORT_REASONS;
Report.REPORT_STATUSES = REPORT_STATUSES;

module.exports = Report;
