const { DataTypes, Model } = require('sequelize');
const { sequelize } = require('../config/database');

class RoommatePost extends Model {}

RoommatePost.init(
  {
    id: {
      type: DataTypes.BIGINT,
      autoIncrement: true,
      primaryKey: true,
    },
    author_id: {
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
    university_id: {
      type: DataTypes.BIGINT,
      allowNull: true,
      references: { model: 'universities', key: 'id' },
      onDelete: 'SET NULL',
    },
    title: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    needed_count: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 1,
    },
    price_per_person: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: true,
    },
    budget_max: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: true,
    },
    gender_preference: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'ANY',
    },
    lifestyle_tags: {
      type: DataTypes.ARRAY(DataTypes.TEXT),
      allowNull: false,
      defaultValue: [],
    },
    move_in_date: {
      type: DataTypes.DATEONLY,
      allowNull: true,
    },
    interested_count: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    status: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: 'ACTIVE',
    },
  },
  {
    sequelize,
    modelName: 'RoommatePost',
    tableName: 'roommate_posts',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    indexes: [
      { fields: ['author_id'] },
      { fields: ['room_id'] },
      { fields: ['status'] },
    ],
  }
);

module.exports = RoommatePost;
