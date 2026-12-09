const { Op } = require('sequelize');
const { extractTextFromBuffer, parseFrontCCCD, parseBackCCCD } = require('../services/ocr.service');
const { sequelize } = require('../config/database');
const LandlordUser = require('../models/LandlordUser');
const User = require('../models/User');

const verifyLandlordEkyc = async (req, res, next) => {
    try {
        // upload.fields trả về object { fieldname: [file] } (giữ fallback array nếu test truyền mảng)
        const filesObj = req.files && !Array.isArray(req.files) ? req.files : null;
        const filesArr = Array.isArray(req.files) ? req.files : [];
        const frontFile = filesObj
            ? (filesObj.front?.[0] || filesObj.frontImage?.[0])
            : (filesArr.find(f => f.fieldname === 'front' || f.fieldname === 'frontImage') || filesArr[0]);
        const backFile = filesObj
            ? (filesObj.back?.[0] || filesObj.backImage?.[0])
            : (filesArr.find(f => f.fieldname === 'back' || f.fieldname === 'backImage') || filesArr[1]);

        if (!frontFile || !backFile) {
            return res.status(400).json({
                success: false,
                message: 'Vui lòng tải lên đủ cả 2 mặt CCCD',
            });
        }

        // 1. Quét OCR song song cả 2 mặt CCCD
        const [frontResult, backResult] = await Promise.allSettled([
            frontFile.buffer ? extractTextFromBuffer(frontFile.buffer) : Promise.resolve(''),
            backFile.buffer ? extractTextFromBuffer(backFile.buffer) : Promise.resolve(''),
        ]);

        for (const r of [frontResult, backResult]) {
            if (r.status === 'rejected' && r.reason?.statusCode) {
                throw r.reason;
            }
        }

        const frontText = frontResult.status === 'fulfilled' ? frontResult.value : '';
        const backText = backResult.status === 'fulfilled' ? backResult.value : '';

        const extractedData = parseFrontCCCD(frontText);
        const backData = parseBackCCCD(backText);

        // Nếu không trích xuất được số CCCD: trả 422 yêu cầu chụp lại, KHÔNG auto ACTIVE
        if (!extractedData.id_card_number) {
            return res.status(422).json({
                success: false,
                message: 'Không thể nhận diện thông tin CCCD từ ảnh. Vui lòng chụp lại ảnh rõ nét, đủ ánh sáng.',
            });
        }

        const hasValidBackCccd = Boolean(
            backData.issue_date ||
            backData.issue_place ||
            /Cục\s+Cảnh\s+sát|Bộ\s+Công\s+an|Đặc\s*điểm\s*nhận\s*dạng|Ngày,?\s*tháng,?\s*năm|Date\s+of\s+issue/i.test(backText)
        );
        if (!hasValidBackCccd) {
            return res.status(422).json({
                success: false,
                message: 'Không thể nhận diện mặt sau CCCD. Vui lòng chụp lại ảnh mặt sau rõ nét, đủ ánh sáng.',
            });
        }

        // 2. Cập nhật CCCD và kích hoạt tài khoản chủ trọ trong 1 transaction
        const userId = req.user.id;
        const transaction = await sequelize.transaction();
        try {
            const duplicateCccd = await LandlordUser.findOne({
                where: {
                    identity_card_number: extractedData.id_card_number,
                    user_id: { [Op.ne]: userId },
                },
                transaction,
            });
            if (duplicateCccd) {
                await transaction.rollback();
                return res.status(409).json({
                    success: false,
                    message: 'Số CCCD này đã được sử dụng cho tài khoản khác.',
                });
            }

            const cccdFields = {
                identity_card_number: extractedData.id_card_number,
                cccd_full_name: extractedData.full_name || null,
                date_of_birth: extractedData.dob || null,
                gender: extractedData.gender || null,
                place_of_origin: extractedData.place_of_origin || null,
                place_of_residence: extractedData.place_of_residence || null,
                issue_date: backData.issue_date || null,
                issue_place: backData.issue_place || null,
            };

            const existingProfile = await LandlordUser.findOne({
                where: { user_id: userId },
                transaction,
            });
            if (existingProfile) {
                await existingProfile.update(cccdFields, { transaction });
            } else {
                await LandlordUser.create({ user_id: userId, ...cccdFields }, { transaction });
            }
            await User.update(
                { status: 'ACTIVE' },
                { where: { id: userId }, transaction }
            );
            await transaction.commit();
        } catch (txError) {
            if (!transaction.finished) await transaction.rollback();
            throw txError;
        }

        return res.json({
            success: true,
            message: 'Nhận diện CCCD và kích hoạt tài khoản thành công',
            data: {
                id_number: extractedData.id_card_number,
                full_name: extractedData.full_name,
                date_of_birth: extractedData.dob,
                gender: extractedData.gender,
                place_of_origin: extractedData.place_of_origin,
                place_of_residence: extractedData.place_of_residence,
                issue_date: backData.issue_date,
                issue_place: backData.issue_place,
            },
        });
    } catch (error) {
        next(error);
    }
};

module.exports = {
    verifyLandlordEkyc,
};