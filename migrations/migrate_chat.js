/**
 * Cách sử dụng (CLI out-of-band - KHÔNG chạy tự động khi khởi động server):
 *   node migrations/migrate_chat.js up       --> Áp dụng migration (tạo bảng và indexes)
 *   node migrations/migrate_chat.js down     --> Rollback (xóa bảng và indexes)
 *   node migrations/migrate_chat.js status   --> Kiểm tra trạng thái hiện tại của bảng và indexes
 */

const fs = require('fs');
const path = require('path');
const { sequelize } = require('../src/config/database');

const sqlFilePath = path.join(__dirname, '001_create_chat_tables.sql');

async function checkStatus() {
  try {
    await sequelize.authenticate();
    console.log('🔗 Kết nối PostgreSQL thành công.');

    const [tables] = await sequelize.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' 
        AND table_name IN ('conversations', 'messages');
    `);

    const tableNames = tables.map(t => t.table_name);
    console.log('\n📊 [TRẠNG THÁI BẢNG]');
    console.log(` - conversations: ${tableNames.includes('conversations') ? '✅ ĐÃ TỒN TẠI' : '❌ CHƯA CÓ'}`);
    console.log(` - messages:      ${tableNames.includes('messages') ? '✅ ĐÃ TỒN TẠI' : '❌ CHƯA CÓ'}`);

    const [indexes] = await sequelize.query(`
      SELECT indexname, tablename 
      FROM pg_indexes 
      WHERE schemaname = 'public' 
        AND tablename IN ('conversations', 'messages');
    `);

    console.log('\n🔍 [TRẠNG THÁI INDEXES]');
    if (indexes.length === 0) {
      console.log(' - Chưa có index nào cho Chat.');
    } else {
      indexes.forEach(idx => {
        console.log(` - [${idx.tablename}] ${idx.indexname}`);
      });
    }
  } catch (error) {
    console.error('❌ Lỗi kiểm tra trạng thái:', error.message);
  } finally {
    await sequelize.close();
  }
}

async function runUp() {
  const t = await sequelize.transaction();
  try {
    await sequelize.authenticate();
    console.log('🔗 Kết nối database thành công...');
    console.log('🚀 Đang thực thi Migration UP cho module Chat...');

    // 1. Tạo bảng conversations
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS conversations (
          id BIGSERIAL PRIMARY KEY,
          student_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          landlord_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          room_id BIGINT REFERENCES rooms(id) ON DELETE RESTRICT,
          last_message_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
          created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `, { transaction: t });
    console.log('  ✅ Bảng conversations đã sẵn sàng.');

    // 2. Tạo bảng messages
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS messages (
          id BIGSERIAL PRIMARY KEY,
          conversation_id BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
          sender_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          content TEXT NOT NULL,
          is_read BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `, { transaction: t });
    console.log('  ✅ Bảng messages đã sẵn sàng.');

    // 3. Tạo các chỉ mục truy vấn
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_conversations_student_lastmsg 
      ON conversations (student_id, last_message_at DESC);
    `, { transaction: t });

    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_conversations_landlord_lastmsg 
      ON conversations (landlord_id, last_message_at DESC);
    `, { transaction: t });

    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_messages_conv_created 
      ON messages (conversation_id, created_at DESC);
    `, { transaction: t });

    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_messages_unread 
      ON messages (conversation_id, is_read) 
      WHERE is_read = FALSE;
    `, { transaction: t });
    console.log('  ✅ Các chỉ mục truy vấn (Query Indexes) đã sẵn sàng.');

    // 4. Tạo các Partial Unique Indexes
    await sequelize.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_conv_with_room 
      ON conversations (student_id, landlord_id, room_id) 
      WHERE room_id IS NOT NULL;
    `, { transaction: t });

    await sequelize.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_conv_without_room 
      ON conversations (student_id, landlord_id) 
      WHERE room_id IS NULL;
    `, { transaction: t });
    console.log('  ✅ Các Partial Unique Indexes đã sẵn sàng.');

    await t.commit();
    console.log('\n🎉 [HOÀN TẤT] Migration UP thành công 100%!');
  } catch (error) {
    await t.rollback();
    console.error('❌ [THẤT BẠI] Lỗi migration UP, đã rollback toàn bộ:', error.message);
    process.exit(1);
  } finally {
    await sequelize.close();
  }
}

async function runDown() {
  const t = await sequelize.transaction();
  try {
    await sequelize.authenticate();
    console.log('🔗 Kết nối database thành công...');
    console.log('⚠️ Đang thực thi Migration DOWN (Rollback)...');

    await sequelize.query(`DROP INDEX IF EXISTS idx_unique_conv_without_room;`, { transaction: t });
    await sequelize.query(`DROP INDEX IF EXISTS idx_unique_conv_with_room;`, { transaction: t });
    await sequelize.query(`DROP INDEX IF EXISTS idx_messages_unread;`, { transaction: t });
    await sequelize.query(`DROP INDEX IF EXISTS idx_messages_conv_created;`, { transaction: t });
    await sequelize.query(`DROP INDEX IF EXISTS idx_conversations_landlord_lastmsg;`, { transaction: t });
    await sequelize.query(`DROP INDEX IF EXISTS idx_conversations_student_lastmsg;`, { transaction: t });
    await sequelize.query(`DROP TABLE IF EXISTS messages;`, { transaction: t });
    await sequelize.query(`DROP TABLE IF EXISTS conversations;`, { transaction: t });

    await t.commit();
    console.log('\n🎉 [HOÀN TẤT] Migration DOWN (Rollback) thành công!');
  } catch (error) {
    await t.rollback();
    console.error('❌ [THẤT BẠI] Lỗi rollback:', error.message);
    process.exit(1);
  } finally {
    await sequelize.close();
  }
}

const action = (process.argv[2] || 'status').toLowerCase();

if (action === 'up') {
  runUp();
} else if (action === 'down') {
  runDown();
} else if (action === 'status') {
  checkStatus();
} else {
  console.log(`Lệnh không hợp lệ: "${action}". Vui lòng dùng: up | down | status`);
  process.exit(1);
}
