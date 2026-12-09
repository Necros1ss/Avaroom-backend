/**
 * Dịch vụ OCR nhận diện văn bản CCCD tiếng Việt
 * Sử dụng OCR.space Cloud API với cả phương thức Multipart FormData lẫn Base64
 * Hỗ trợ nhận diện tiếng Việt (language: 'vnm', OCREngine: '2' và '1')
 */
const env = require('../config/env');

const createHttpError = (statusCode, message) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

const detectImageMeta = (buf) => {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', filename: 'card.jpg' };
  }
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { mime: 'image/png', filename: 'card.png' };
  }
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { mime: 'image/webp', filename: 'card.webp' };
  }
  return null;
};

async function extractTextFromBuffer(imageBuffer) {
  if (!imageBuffer || imageBuffer.length === 0) return '';

  const maxBytes = (env.OCR_MAX_FILE_SIZE_KB || 1024) * 1024;
  if (imageBuffer.length > maxBytes) {
    throw createHttpError(
      413,
      `Ảnh vượt quá dung lượng tối đa cho phép (${env.OCR_MAX_FILE_SIZE_KB || 1024}KB). Vui lòng nén ảnh hoặc giảm độ phân giải trước khi tải lên.`
    );
  }

  const configuredKeys = Array.isArray(env.OCR_SPACE_API_KEYS) && env.OCR_SPACE_API_KEYS.length > 0
    ? env.OCR_SPACE_API_KEYS
    : [env.OCR_SPACE_API_KEY];
  const apiKeys = Array.from(
    new Set([
      ...configuredKeys,
      ...(env.NODE_ENV !== 'production' ? ['helloworld'] : []),
    ].filter(Boolean))
  );

  if (apiKeys.length === 0) {
    console.error('❌ [OCR Service] Thiếu OCR_SPACE_API_KEYS / OCR_SPACE_API_KEY');
    throw createHttpError(503, 'Dịch vụ nhận diện OCR chưa được cấu hình (thiếu OCR_SPACE_API_KEY).');
  }

  const meta = detectImageMeta(imageBuffer);
  if (!meta) {
    throw createHttpError(400, 'File ảnh không hợp lệ hoặc bị hỏng. Vui lòng chụp lại ảnh định dạng JPG, PNG hoặc WEBP.');
  }
  const { mime, filename } = meta;
  let lastServiceError = null;

  for (const apiKey of apiKeys) {
    for (const engine of ['2', '1']) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000);
      try {
        const blob = new Blob([imageBuffer], { type: mime });
        const fd = new FormData();
        fd.append('apikey', apiKey);
        fd.append('language', 'vnm');
        fd.append('isOverlayRequired', 'false');
        fd.append('detectOrientation', 'true');
        fd.append('scale', 'true');
        fd.append('OCREngine', engine);
        fd.append('file', blob, filename);

        const response = await fetch('https://api.ocr.space/parse/image', {
          method: 'POST',
          body: fd,
          signal: controller.signal,
        });

        if (response.status === 400) {
          throw createHttpError(422, 'Ảnh không hợp lệ hoặc không thể đọc được. Vui lòng chụp lại ảnh rõ nét hơn.');
        }

        if (response.status === 413) {
          throw createHttpError(413, 'Ảnh vượt quá dung lượng tối đa cho phép của dịch vụ OCR.');
        }

        if (response.status === 429) {
          console.warn(`⚠️ OCR HTTP 429 (Engine ${engine})`);
          lastServiceError = createHttpError(429, 'Dịch vụ nhận diện OCR đang quá tải. Vui lòng thử lại sau ít phút.');
          break; // Key hiện tại bị rate limit, chuyển sang key khác
        }

        if (!response.ok) {
          console.warn(`⚠️ OCR HTTP ${response.status} (Engine ${engine})`);
          lastServiceError = createHttpError(503, 'Dịch vụ nhận diện OCR tạm thời gián đoạn. Vui lòng thử lại sau.');
          continue;
        }

        const data = await response.json();

        if (data.ParsedResults && data.ParsedResults.length > 0) {
          const text = data.ParsedResults[0].ParsedText || '';
          if (text.trim().length > 0) {
            return text;
          }
        }

        if (!data.IsErroredOnProcessing) {
          lastServiceError = null;
        }

        if (data.ErrorMessage) {
          const errMsg = Array.isArray(data.ErrorMessage) ? data.ErrorMessage.join('; ') : String(data.ErrorMessage);
          console.warn(`⚠️ OCR Service Message (Engine ${engine}):`, errMsg);
          if (/file\s*size|1024|too\s*large/i.test(errMsg)) {
            throw createHttpError(413, 'Ảnh vượt quá dung lượng tối đa cho phép của dịch vụ OCR.');
          }
          if (/too\s*small|resolution|corrupt|invalid.*image/i.test(errMsg)) {
            lastServiceError = createHttpError(422, 'Ảnh có độ phân giải quá nhỏ hoặc không hợp lệ. Vui lòng chụp lại ảnh rõ nét hơn.');
          } else if (data.IsErroredOnProcessing) {
            lastServiceError = createHttpError(503, 'Dịch vụ nhận diện OCR gặp lỗi khi xử lý ảnh. Vui lòng thử lại.');
          }
        }
      } catch (err) {
        if (err.statusCode) throw err;
        console.warn(`⚠️ OCR fetch error (Engine ${engine}): ${err.message}`);
        lastServiceError = createHttpError(
          503,
          err.name === 'AbortError'
            ? 'Dịch vụ nhận diện OCR phản hồi quá chậm. Vui lòng thử lại.'
            : 'Không thể kết nối tới dịch vụ nhận diện OCR. Vui lòng thử lại sau.'
        );
      } finally {
        clearTimeout(timeoutId);
      }
    }
  }

  if (lastServiceError) {
    throw lastServiceError;
  }

  return '';
}

/**
 * Phân tích và trích xuất thông tin mặt trước CCCD Việt Nam
 */
function parseFrontCCCD(rawText) {
  const result = {
    id_card_number: null,
    full_name: null,
    dob: null,
    gender: null,
    place_of_origin: null,
    place_of_residence: null,
  };

  if (!rawText || rawText.trim().length === 0) {
    return result;
  }

  const cleanText = rawText.replace(/\r/g, '');

  // 1. Số CCCD (12 chữ số)
  const cccdMatch = cleanText.match(/\b\d{12}\b/)
    || cleanText.match(/(?:Số\s*định\s*danh\s*cá\s*nhân|Số|No\.?|Số\s*\/\s*No\.?)[\s:.]*([0-9\s]{12,16})/i);

  if (cccdMatch) {
    const cleanDigits = (cccdMatch[1] || cccdMatch[0]).replace(/\s+/g, '');
    if (/^\d{12}$/.test(cleanDigits)) {
      result.id_card_number = cleanDigits;
    }
  }

  if (!result.id_card_number) {
    const spaced = cleanText.match(/\b(\d{3})\s+(\d{3})\s+(\d{6})\b/);
    if (spaced) {
      result.id_card_number = `${spaced[1]}${spaced[2]}${spaced[3]}`;
    }
  }

  // 2. Họ và tên (ưu tiên dòng kế tiếp sau nhãn, sau đó mới xét cùng dòng)
  const nameLabel = '(?:Họ,?\\s*chữ\\s*đệm\\s*và\\s*tên\\s*khai\\s*sinh|Họ và tên|Full name|Họ tên|Ho va ten)';
  const nextLineNameMatch = cleanText.match(new RegExp(`${nameLabel}[^\\n]*\\n+\\s*([A-ZÀ-Ỹ][A-ZÀ-Ỹ\\s]{2,40})`));
  const sameLineNameMatch = cleanText.match(new RegExp(`${nameLabel}\\s*[:.]\\s*([A-ZÀ-Ỹ][A-ZÀ-Ỹ\\s]{2,40})`));
  const rawNameCandidate = (nextLineNameMatch && nextLineNameMatch[1]) || (sameLineNameMatch && sameLineNameMatch[1]);

  if (rawNameCandidate) {
    const candidate = rawNameCandidate.split('\n')[0].trim();
    if (candidate.length >= 4 && !/CỘNG HÒA|VIỆT NAM|CĂN CƯỚC|CÔNG DÂN/i.test(candidate)) {
      result.full_name = candidate;
    }
  }

  if (!result.full_name) {
    const lines = cleanText.split('\n').map((l) => l.trim()).filter(Boolean);
    const candidateName = lines.find((line) =>
      /^[A-ZÀ-Ỹ\s]{4,35}$/.test(line) &&
      !line.includes('CỘNG HÒA') &&
      !line.includes('VIỆT NAM') &&
      !line.includes('CĂN CƯỚC') &&
      !line.includes('CÔNG DÂN') &&
      !line.includes('ĐỘC LẬP') &&
      !line.includes('HẠNH PHÚC') &&
      !line.includes('GIÁ TRỊ') &&
      !line.includes('THÔNG TIN')
    );
    if (candidateName) result.full_name = candidateName;
  }

  // 3. Ngày sinh (dd/mm/yyyy hoặc dd-mm-yyyy)
  const dobMatch = cleanText.match(/(?:Ngày,?\s*tháng,?\s*năm\s*sinh|Ngày sinh|Date of birth|Sinh ngày)[\s:.]*(\d{2}[\/\.-]\d{2}[\/\.-]\d{4})/i)
    || cleanText.match(/(\d{2}[\/\.-]\d{2}[\/\.-]\d{4})/);
  if (dobMatch) {
    result.dob = dobMatch[1].replace(/[\.-]/g, '/');
  }

  // 4. Giới tính (không dùng \b quanh chữ có dấu "Nữ" vì JS \b chỉ khớp ASCII)
  const labeledGender = cleanText.match(/(?:giới\s*tính|sex)[^\n]*?(nam|nữ)/iu);
  const standaloneGender = labeledGender || cleanText.match(/(?:^|[^\p{L}])(nữ|nam)(?:$|[^\p{L}])/iu);
  if (standaloneGender) {
    result.gender = standaloneGender[1].toLowerCase() === 'nữ' ? 'Nữ' : 'Nam';
  }

  // 5. Nơi thường trú (hỗ trợ địa chỉ 2+ dòng và lọc nhãn "Có giá trị đến" bị OCR xen giữa)
  const resLabelMatch = cleanText.match(
    /(?:Nơi\s*thường\s*trú|Place\s*of\s*residence|Thường\s*trú)(?:\s*\/\s*Place\s*of\s*residence)?[^\S\n]*[:.\-]*[^\S\n]*/i
  );
  if (resLabelMatch) {
    const afterLabel = cleanText.slice(resLabelMatch.index + resLabelMatch[0].length);
    const rawLines = afterLabel.split('\n').slice(0, 5);
    const addrParts = [];
    for (const rawLine of rawLines) {
      let line = rawLine
        .replace(/c[oóòỏõọ]\s*gi[aáàảãạ]\s*tr[iịìỉĩ]\s*[dđ][eêếềểễệ]n.*/iu, '')
        .replace(/date\s*of\s*expiry.*/i, '')
        .replace(/^\/?\s*Place\s+of\s+residence\s*[:.\-]*/i, '')
        .trim();
      if (!line) continue;
      // Bỏ qua dòng chỉ chứa ngày hết hạn ở cột trái (dd/mm/yyyy)
      if (/^\d{2}[\/\.-]\d{2}[\/\.-]\d{4}$/.test(line)) continue;
      addrParts.push(line);
      if (addrParts.length >= 2 && /(?:TP\.?|Thành\s*phố|Tỉnh)\s+\S/i.test(line)) break;
    }
    let residence = '';
    for (const part of addrParts) {
      if (!residence) {
        residence = part;
      } else if (
        residence.endsWith(',') ||
        /^(?:Phường|P\.|Xã|Thị\s*trấn|Quận|Q\.|Huyện|Thị\s*xã|TP\.?|Thành\s*phố|Tỉnh)\b/i.test(part)
      ) {
        residence = `${residence.replace(/,\s*$/, '')}, ${part}`;
      } else {
        residence = `${residence} ${part}`;
      }
    }
    residence = residence.replace(/^[,\s:.-]+|[,\s:.-]+$/g, '');
    if (residence.length > 5 && !/^\/?\s*Place\s+of/i.test(residence)) {
      result.place_of_residence = residence;
    }
  }

  // 6. Quê quán
  const originMatch = cleanText.match(
    /(?:Quê\s*quán|Place\s*of\s*origin)(?:\s*\/\s*Place\s*of\s*origin)?[^\S\n]*[:.\-]*[^\S\n]*(?:\n[^\S\n]*)?([^\n]+)/i
  );
  if (originMatch) {
    const origin = originMatch[1].replace(/^[,\s:.-]+|[,\s:.-]+$/g, '').trim();
    if (origin.length > 3 && !/^\/?\s*Place\s+of/i.test(origin)) {
      result.place_of_origin = origin;
    }
  }

  return result;
}

/**
 * Phân tích và trích xuất thông tin mặt sau CCCD Việt Nam
 */
function parseBackCCCD(rawText) {
  const result = {
    issue_date: null,
    issue_place: null,
  };

  if (!rawText || rawText.trim().length === 0) {
    return result;
  }

  const cleanText = rawText.replace(/\r/g, '');
  const dateMatch = cleanText.match(/(?:Ngày,?\s*tháng,?\s*năm|Date of issue)[\s:.]*(\d{2}[\/\.-]\d{2}[\/\.-]\d{4})/i)
    || cleanText.match(/(\d{2}[\/\.-]\d{2}[\/\.-]\d{4})/);
  if (dateMatch) {
    result.issue_date = dateMatch[1].replace(/[\.-]/g, '/');
  }

  if (/Cục\s+Cảnh\s+sát/i.test(cleanText)) {
    result.issue_place = 'Cục Cảnh sát QLHC về TTXH';
  } else if (/Bộ\s+Công\s+an/i.test(cleanText)) {
    result.issue_place = 'Bộ Công an';
  }

  return result;
}

module.exports = {
  extractTextFromBuffer,
  parseFrontCCCD,
  parseBackCCCD,
};
