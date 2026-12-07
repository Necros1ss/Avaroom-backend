const User = require('./User');
const StudentUser = require('./StudentUser');
const LandlordUser = require('./LandlordUser');
const RefreshToken = require('./RefreshToken');
const PasswordResetOtp = require('./PasswordResetOTP');
const Room = require('./Room');
const RoomImage = require('./RoomImage');
const Amenity = require('./Amenity');
const SavedRoom = require('./SavedRoom');
const Appointment = require('./Appointment');
const Conversation = require('./Conversation');
const Message = require('./Message');
const University = require('./University');
const StudentPreference = require('./StudentPreference');
const RoomView = require('./RoomView');
const Review = require('./Review');
const Notification = require('./Notification');
const DeviceToken = require('./DeviceToken');
const RoommatePost = require('./RoommatePost');
const Report = require('./Report');

// Room <-> User (Landlord)
User.hasMany(Room, { as: 'rooms', foreignKey: 'landlord_id', onDelete: 'CASCADE' });
Room.belongsTo(User, { as: 'landlord', foreignKey: 'landlord_id' });

// User (Student) <-> Room qua SavedRoom
User.hasMany(SavedRoom, { as: 'savedRooms', foreignKey: 'student_id', onDelete: 'CASCADE' });
SavedRoom.belongsTo(User, { as: 'student', foreignKey: 'student_id' });

Room.hasMany(SavedRoom, { as: 'savedByStudents', foreignKey: 'room_id', onDelete: 'CASCADE' });
SavedRoom.belongsTo(Room, { as: 'room', foreignKey: 'room_id' });

User.belongsToMany(Room, {
  through: SavedRoom,
  as: 'favoriteRooms',
  foreignKey: 'student_id',
  otherKey: 'room_id',
});
Room.belongsToMany(User, {
  through: SavedRoom,
  as: 'favoritedBy',
  foreignKey: 'room_id',
  otherKey: 'student_id',
});

// Room <-> RoomImage
Room.hasMany(RoomImage, { as: 'images', foreignKey: 'room_id', onDelete: 'CASCADE' });
RoomImage.belongsTo(Room, { as: 'room', foreignKey: 'room_id' });

// Room <-> Amenity (Many-to-Many qua bảng room_amenities)
Room.belongsToMany(Amenity, {
  through: 'room_amenities',
  as: 'amenities',
  foreignKey: 'room_id',
  otherKey: 'amenity_id',
  timestamps: false,
});
Amenity.belongsToMany(Room, {
  through: 'room_amenities',
  as: 'rooms',
  foreignKey: 'amenity_id',
  otherKey: 'room_id',
  timestamps: false,
});

// Appointment associations
// Student <-> Appointment
User.hasMany(Appointment, { as: 'studentAppointments', foreignKey: 'student_id', onDelete: 'CASCADE' });
Appointment.belongsTo(User, { as: 'student', foreignKey: 'student_id' });

// Landlord <-> Appointment
User.hasMany(Appointment, { as: 'landlordAppointments', foreignKey: 'landlord_id', onDelete: 'CASCADE' });
Appointment.belongsTo(User, { as: 'landlord', foreignKey: 'landlord_id' });

// Room <-> Appointment
Room.hasMany(Appointment, { as: 'appointments', foreignKey: 'room_id', onDelete: 'CASCADE' });
Appointment.belongsTo(Room, { as: 'room', foreignKey: 'room_id' });

// ─── Chat Associations ────────────────────────────────────────────────────────
// User (Student) <-> Conversation
User.hasMany(Conversation, { as: 'studentConversations', foreignKey: 'student_id', onDelete: 'CASCADE' });
Conversation.belongsTo(User, { as: 'student', foreignKey: 'student_id' });

// User (Landlord) <-> Conversation
User.hasMany(Conversation, { as: 'landlordConversations', foreignKey: 'landlord_id', onDelete: 'CASCADE' });
Conversation.belongsTo(User, { as: 'landlord', foreignKey: 'landlord_id' });

// Room <-> Conversation
// Áp dụng onDelete: 'RESTRICT' để ngăn chặn xóa phòng làm biến đổi hội thoại có phòng thành direct chat ngoài ý muốn
Room.hasMany(Conversation, { as: 'conversations', foreignKey: 'room_id', onDelete: 'RESTRICT' });
Conversation.belongsTo(Room, { as: 'room', foreignKey: 'room_id' });

// Conversation <-> Message
Conversation.hasMany(Message, { as: 'messages', foreignKey: 'conversation_id', onDelete: 'CASCADE' });
Message.belongsTo(Conversation, { as: 'conversation', foreignKey: 'conversation_id' });

// User (Sender) <-> Message
User.hasMany(Message, { as: 'sentMessages', foreignKey: 'sender_id', onDelete: 'CASCADE' });
Message.belongsTo(User, { as: 'sender', foreignKey: 'sender_id' });

// User <-> LandlordUser (1-1)
User.hasOne(LandlordUser, { as: 'landlordProfile', foreignKey: 'user_id', onDelete: 'CASCADE' });
LandlordUser.belongsTo(User, { as: 'user', foreignKey: 'user_id' });

User.hasOne(StudentUser, { as: 'studentProfile', foreignKey: 'user_id', onDelete: 'CASCADE' });
StudentUser.belongsTo(User, { as: 'user', foreignKey: 'user_id' });

// StudentUser <-> University
University.hasMany(StudentUser, { as: 'students', foreignKey: 'university_id' });
StudentUser.belongsTo(University, { as: 'university', foreignKey: 'university_id' });

// User <-> StudentPreference (1-1)
User.hasOne(StudentPreference, { as: 'preference', foreignKey: 'user_id', onDelete: 'CASCADE' });
StudentPreference.belongsTo(User, { as: 'user', foreignKey: 'user_id' });

// RoomView <-> Room & User
Room.hasMany(RoomView, { as: 'views', foreignKey: 'room_id', onDelete: 'CASCADE' });
RoomView.belongsTo(Room, { as: 'room', foreignKey: 'room_id' });
User.hasMany(RoomView, { as: 'roomViews', foreignKey: 'user_id', onDelete: 'SET NULL' });
RoomView.belongsTo(User, { as: 'user', foreignKey: 'user_id' });

// Review <-> Room & User (Student)
Room.hasMany(Review, { as: 'reviews', foreignKey: 'room_id', onDelete: 'CASCADE' });
Review.belongsTo(Room, { as: 'room', foreignKey: 'room_id' });
User.hasMany(Review, { as: 'reviews', foreignKey: 'student_id', onDelete: 'CASCADE' });
Review.belongsTo(User, { as: 'student', foreignKey: 'student_id' });

// Notification & DeviceToken <-> User
User.hasMany(Notification, { as: 'notifications', foreignKey: 'user_id', onDelete: 'CASCADE' });
Notification.belongsTo(User, { as: 'user', foreignKey: 'user_id' });
User.hasMany(DeviceToken, { as: 'deviceTokens', foreignKey: 'user_id', onDelete: 'CASCADE' });
DeviceToken.belongsTo(User, { as: 'user', foreignKey: 'user_id' });

// RoommatePost <-> User (Author) & Room
User.hasMany(RoommatePost, { as: 'roommatePosts', foreignKey: 'author_id', onDelete: 'CASCADE' });
RoommatePost.belongsTo(User, { as: 'author', foreignKey: 'author_id' });
Room.hasMany(RoommatePost, { as: 'roommatePosts', foreignKey: 'room_id', onDelete: 'SET NULL' });
RoommatePost.belongsTo(Room, { as: 'room', foreignKey: 'room_id' });

// Report <-> User & Room
User.hasMany(Report, { as: 'submittedReports', foreignKey: 'reporter_id', onDelete: 'CASCADE' });
Report.belongsTo(User, { as: 'reporter', foreignKey: 'reporter_id' });
Room.hasMany(Report, { as: 'reports', foreignKey: 'reported_room_id', onDelete: 'SET NULL' });
Report.belongsTo(Room, { as: 'reportedRoom', foreignKey: 'reported_room_id' });
User.hasMany(Report, { as: 'receivedReports', foreignKey: 'reported_user_id', onDelete: 'SET NULL' });
Report.belongsTo(User, { as: 'reportedUser', foreignKey: 'reported_user_id' });

module.exports = {
  User,
  StudentUser,
  LandlordUser,
  RefreshToken,
  PasswordResetOtp,
  Room,
  RoomImage,
  Amenity,
  SavedRoom,
  Appointment,
  Conversation,
  Message,
  University,
  StudentPreference,
  RoomView,
  Review,
  Notification,
  DeviceToken,
  RoommatePost,
  Report,
};
