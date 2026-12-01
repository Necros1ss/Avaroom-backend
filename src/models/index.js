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

<<<<<<< HEAD
// Conversation associations (Chat sinh viên <-> chủ trọ)
=======
// ─── Chat Associations ────────────────────────────────────────────────────────
>>>>>>> origin
// User (Student) <-> Conversation
User.hasMany(Conversation, { as: 'studentConversations', foreignKey: 'student_id', onDelete: 'CASCADE' });
Conversation.belongsTo(User, { as: 'student', foreignKey: 'student_id' });

// User (Landlord) <-> Conversation
User.hasMany(Conversation, { as: 'landlordConversations', foreignKey: 'landlord_id', onDelete: 'CASCADE' });
Conversation.belongsTo(User, { as: 'landlord', foreignKey: 'landlord_id' });

// Room <-> Conversation
<<<<<<< HEAD
Room.hasMany(Conversation, { as: 'conversations', foreignKey: 'room_id', onDelete: 'SET NULL' });
=======
// Áp dụng onDelete: 'RESTRICT' để ngăn chặn xóa phòng làm biến đổi hội thoại có phòng thành direct chat ngoài ý muốn
Room.hasMany(Conversation, { as: 'conversations', foreignKey: 'room_id', onDelete: 'RESTRICT' });
>>>>>>> origin
Conversation.belongsTo(Room, { as: 'room', foreignKey: 'room_id' });

// Conversation <-> Message
Conversation.hasMany(Message, { as: 'messages', foreignKey: 'conversation_id', onDelete: 'CASCADE' });
Message.belongsTo(Conversation, { as: 'conversation', foreignKey: 'conversation_id' });

<<<<<<< HEAD
// User (sender) <-> Message
=======
// User (Sender) <-> Message
>>>>>>> origin
User.hasMany(Message, { as: 'sentMessages', foreignKey: 'sender_id', onDelete: 'CASCADE' });
Message.belongsTo(User, { as: 'sender', foreignKey: 'sender_id' });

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
};
