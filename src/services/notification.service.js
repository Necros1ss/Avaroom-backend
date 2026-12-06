const { Notification, DeviceToken } = require('../models');

let firebaseAdmin = null;
function getFirebaseMessaging() {
  if (firebaseAdmin === false) return null;
  if (firebaseAdmin) return firebaseAdmin.messaging();
  try {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw) {
      firebaseAdmin = false;
      return null;
    }
    // Optional dependency: only used when firebase-admin + service account are configured
    const admin = require('firebase-admin');
    if (!admin.apps.length) {
      admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
    }
    firebaseAdmin = admin;
    return admin.messaging();
  } catch (err) {
    console.warn('⚠️ FCM chưa sẵn sàng:', err.message);
    firebaseAdmin = false;
    return null;
  }
}

/**
 * Tạo thông báo in-app và đẩy FCM (nếu đã cấu hình Firebase)
 */
async function createNotification({ userId, title, body, type = 'SYSTEM', referenceId = null, referenceType = null }) {
  if (!userId || !title || !body) return null;
  try {
    const notif = await Notification.create({
      user_id: userId,
      title: String(title).slice(0, 200),
      content: String(body),
      type,
      reference_id: referenceId || null,
      reference_type: referenceType || null,
      is_read: false,
    });

    const messaging = getFirebaseMessaging();
    if (messaging) {
      const tokens = await DeviceToken.findAll({
        where: { user_id: userId },
        attributes: ['fcm_token'],
      });
      const tokenList = tokens.map((t) => t.fcm_token).filter(Boolean);
      if (tokenList.length > 0) {
        messaging
          .sendEachForMulticast({
            tokens: tokenList,
            notification: { title: notif.title, body: notif.content },
            data: {
              type: String(type),
              reference_id: referenceId ? String(referenceId) : '',
              notification_id: String(notif.id),
            },
          })
          .catch((e) => console.warn('⚠️ FCM sendEachForMulticast error:', e.message));
      }
    }
    return notif;
  } catch (err) {
    console.error('❌ [createNotification Error]:', err.message);
    return null;
  }
}

module.exports = { createNotification };
