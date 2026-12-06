const multer = require('multer');
const env = require('../config/env');

const storage = multer.memoryStorage();

const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const fileFilter = (req, file, cb) => {
    if (file.mimetype && ALLOWED_IMAGE_MIME_TYPES.has(file.mimetype)) {
        cb(null, true);
    } else {
        const err = new Error('Chỉ chấp nhận file hình ảnh (jpg, jpeg, png, webp)!');
        err.statusCode = 400;
        cb(err, false);
    }
};

const upload = multer({
    storage,
    limits: { fileSize: 10 * 1024 * 1024 }, // Tối đa 10MB
    fileFilter,
});

upload.ocr = multer({
    storage,
    limits: { fileSize: env.OCR_MAX_FILE_SIZE_KB * 1024 },
    fileFilter,
});

module.exports = upload;