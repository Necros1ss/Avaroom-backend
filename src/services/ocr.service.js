/**
 * Dịch vụ OCR nhận diện văn bản CCCD tiếng Việt
 * Sử dụng OCR.space Cloud API với cả phương thức Multipart FormData lẫn Base64
 * Hỗ trợ nhận diện tiếng Việt (language: 'vnm', OCREngine: '2' và '1')
 */
const env = require('../config/env');

async function extractTextFromBuffer(imageBuffer) {
  if (!imageBuffer || imageBuffer.length === 0) return '';

  const apiKeys = [
    env.OCR_SPACE_API_KEY,
    ...(env.NODE_ENV !== 'production' ? ['helloworld'] : []),
  ].filter(Boolean);
  for (const apiKey of apiKeys) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    try {
      const blob = new Blob([imageBuffer], { type: 'image/jpeg' });
      const fd = new FormData();
      fd.append('apikey', apiKey);
      fd.append('language', 'vnm');
      fd.append('isOverlayRequired', 'false');
      fd.append('detectOrientation', 'true');
      fd.append('scale', 'true');
      fd.append('OCREngine', '2');
      fd.append('file', blob, 'cccd.jpg');

      const response = await fetch('https://api.ocr.space/parse/image', {
        method: 'POST',
        body: fd,
        signal: controller.signal,
      });

      if (!response.ok) {
        console.warn(`⚠️ OCR HTTP ${response.status}`);
        continue;
      }

      const data = await response.json();

      if (data.ParsedResults && data.ParsedResults.length > 0) {
        const text = data.ParsedResults[0].ParsedText || '';
        if (text.trim().length > 0) {
          return text;
        }
      }

      if (data.ErrorMessage) {
        console.warn('⚠️ OCR Service Message:', data.ErrorMessage);
      }
    } catch (err) {
      console.warn(`⚠️ OCR fetch error: ${err.message}`);
    } finally {
      clearTimeout(timeoutId);
    }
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
    || cleanText.match(/(?:Số|No\.?|Số\s*\/\s*No\.?)[\s:.]*([0-9\s]{12,16})/i);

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

  // 2. Họ và tên (ưu tiên dòng kế tiếp sau nhãn "Họ và tên / Full name", sau đó mới xét cùng dòng)
  const nextLineNameMatch = cleanText.match(/(?:Họ và tên|Full name|Họ tên|Ho va ten)[^\n]*\n+\s*([A-ZÀ-Ỹ][A-ZÀ-Ỹ\s]{2,40})/);
  const sameLineNameMatch = cleanText.match(/(?:Họ và tên|Full name|Họ tên|Ho va ten)\s*[:.]\s*([A-ZÀ-Ỹ][A-ZÀ-Ỹ\s]{2,40})/);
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
  const dobMatch = cleanText.match(/(?:Ngày sinh|Date of birth|Sinh ngày)[\s:.]*(\d{2}[\/\.-]\d{2}[\/\.-]\d{4})/i)
    || cleanText.match(/(\d{2}[\/\.-]\d{2}[\/\.-]\d{4})/);
  if (dobMatch) {
    result.dob = dobMatch[1].replace(/[\.-]/g, '/');
  }

  // 4. Giới tính
  if (/giới tính[:\s]*nam/i.test(cleanText) || /\bNam\b/.test(cleanText)) {
    result.gender = 'Nam';
  } else if (/giới tính[:\s]*nữ/i.test(cleanText) || /\bNữ\b/i.test(cleanText)) {
    result.gender = 'Nữ';
  }

  // 5. Nơi thường trú
  const resMatch = cleanText.match(/(?:Nơi thường trú|Place of residence|Thường trú)[\s:.]*([^\n]+(?:\n[^\n]+)?)/i);
  if (resMatch) {
    let residence = resMatch[1].replace(/\n/g, ', ').replace(/Có giá trị đến.*/i, '').trim();
    residence = residence.replace(/^[,\s:.-]+|[,\s:.-]+$/g, '');
    if (residence.length > 5) {
      result.place_of_residence = residence;
    }
  }

  // 6. Quê quán
  const originMatch = cleanText.match(/(?:Quê quán|Place of origin)[\s:.]*([^\n]+)/i);
  if (originMatch) {
    let origin = originMatch[1].replace(/^[,\s:.-]+|[,\s:.-]+$/g, '').trim();
    if (origin.length > 3) {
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
