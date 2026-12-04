const { extractTextFromBuffer, parseFrontCCCD, parseBackCCCD } = require('../services/ocr.service');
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

        // 2. Cập nhật số CCCD vào bảng landlord_profiles của chủ trọ
        const userId = req.user.id;
        await LandlordUser.update(
            {
                identity_card_number: extractedData.id_card_number,
            },
            { where: { user_id: userId } }
        );

        // 3. Kích hoạt tài khoản chủ trọ sang ACTIVE
        await User.update(
            { status: 'ACTIVE' },
            { where: { id: userId } }
        );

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