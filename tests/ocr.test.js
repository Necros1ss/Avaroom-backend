const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const env = require('../src/config/env');
const upload = require('../src/middleware/upload.middleware');
const { extractTextFromBuffer, parseFrontCCCD } = require('../src/services/ocr.service');
const { parseStudentCardText, normalizeStudentCode, shouldUpdateStudentName } = require('../src/controllers/student.controller');

test('parseFrontCCCD: parses bilingual chip CCCD (female, origin, residence) and 2024 ID card', () => {
  const chipCard = `CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
CĂN CƯỚC CÔNG DÂN
Số / No.: 079203012345
Họ và tên / Full name:
NGUYỄN THỊ HỒNG NHUNG
Ngày sinh / Date of birth: 20/05/2004
Giới tính / Sex: Nữ
Quê quán / Place of origin:
Xã Hòa Phú, Huyện Củ Chi, TP. Hồ Chí Minh
Nơi thường trú / Place of residence:
123 Nguyễn Văn Cừ, P.4, Q.5
TP. Hồ Chí Minh
Có giá trị đến: 20/05/2029`;

  const parsedChip = parseFrontCCCD(chipCard);
  assert.equal(parsedChip.id_card_number, '079203012345');
  assert.equal(parsedChip.full_name, 'NGUYỄN THỊ HỒNG NHUNG');
  assert.equal(parsedChip.dob, '20/05/2004');
  assert.equal(parsedChip.gender, 'Nữ');
  assert.equal(parsedChip.place_of_origin, 'Xã Hòa Phú, Huyện Củ Chi, TP. Hồ Chí Minh');
  assert.equal(parsedChip.place_of_residence, '123 Nguyễn Văn Cừ, P.4, Q.5, TP. Hồ Chí Minh');

  const card2024 = `CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
CĂN CƯỚC
Số định danh cá nhân: 079204098765
Họ, chữ đệm và tên khai sinh:
LÊ QUỐC BẢO
Ngày, tháng, năm sinh: 12/03/2004
Giới tính: Nam`;

  const parsed2024 = parseFrontCCCD(card2024);
  assert.equal(parsed2024.id_card_number, '079204098765');
  assert.equal(parsed2024.full_name, 'LÊ QUỐC BẢO');
  assert.equal(parsed2024.dob, '12/03/2004');
  assert.equal(parsed2024.gender, 'Nam');
});

test('parseFrontCCCD: handles 2-line residence interleaved with unaccented expiry label', () => {
  const interleaved = `CĂN CƯỚC CÔNG DÂN
Số / No.: 079203099999
Họ và tên / Full name:
TRẦN VĂN B
Ngày sinh / Date of birth: 10/10/1995
Giới tính / Sex: Nam
Quê quán / Place of origin: Quảng Ngãi
Nơi thường trú / Place of residence: 225/13/11/6 Phạm
Có giá trị đên
10/10/2035
Văn Bạch, Phường 15, Tân Bình, TP. Hồ Chí Minh`;

  const parsed = parseFrontCCCD(interleaved);
  assert.equal(
    parsed.place_of_residence,
    '225/13/11/6 Phạm Văn Bạch, Phường 15, Tân Bình, TP. Hồ Chí Minh'
  );
});

test('parseStudentCardText: parses bilingual student card and rejects phone number on non-student text', () => {
  const studentCard = `TRƯỜNG ĐẠI HỌC CÔNG NGHỆ TP.HCM (HUTECH)
THẺ SINH VIÊN / STUDENT ID CARD
Họ và tên / Full name:
TRẦN MINH KHOA
Mã số sinh viên: 2280601234
Khóa: 2022 - 2026
Hotline: 02854457777`;

  const parsedCard = parseStudentCardText(studentCard);
  assert.equal(parsedCard.student_code, '2280601234');
  assert.equal(parsedCard.full_name, 'TRẦN MINH KHOA');
  assert.equal(parsedCard.university, 'TRƯỜNG ĐẠI HỌC CÔNG NGHỆ TP.HCM (HUTECH)');
  assert.equal(parsedCard.academic_year, '2022 - 2026');

  const fakeReceipt = `CỬA HÀNG ĐIỆN THOẠI ABC
Họ tên: Nguyễn Văn B
SĐT: 0912345678`;
  const parsedFake = parseStudentCardText(fakeReceipt);
  assert.equal(parsedFake.student_code, null);

  const unaccentedCard = `TRUONG DAI HOC BACH KHOA TP.HCM
THE SINH VIEN
Ho va ten: TRAN MINH KHOA
MSSV: SE201234
Khoa: 2022 - 2026`;
  const parsedUnaccented = parseStudentCardText(unaccentedCard);
  assert.equal(parsedUnaccented.student_code, 'SE201234');
  assert.equal(parsedUnaccented.full_name, 'TRAN MINH KHOA');
  assert.equal(parsedUnaccented.university, 'TRUONG DAI HOC BACH KHOA TP.HCM');
  assert.equal(parsedUnaccented.academic_year, '2022 - 2026');

  const uitCard = `ĐẠI HỌC QUỐC GIA THÀNH PHỐ HỒ CHÍ MINH
TRƯỜNG ĐẠI HỌC CÔNG NGHỆ THÔNG TIN
THẺ SINH VIÊN
NGUYỄN VĂN A
Khóa 2021
Khoa Công nghệ thông tin
21210123
1500021210123`;
  const parsedUit = parseStudentCardText(uitCard);
  assert.equal(parsedUit.student_code, '21210123');
  assert.equal(parsedUit.full_name, 'NGUYỄN VĂN A');
  assert.equal(parsedUit.academic_year, '2021');

  const uitTitleCase = `ĐẠI HỌC QUỐC GIA TP. HỒ CHÍ MINH
TRƯỜNG ĐẠI HỌC CÔNG NGHỆ THÔNG TIN
THẺ SINH VIÊN
Trần Minh Tuấn
Khóa 2023 - 2027
Khoa Công nghệ Phần mềm
23521512`;
  const parsedUitTitle = parseStudentCardText(uitTitleCase);
  assert.equal(parsedUitTitle.student_code, '23521512');
  assert.equal(parsedUitTitle.full_name, 'Trần Minh Tuấn');
  assert.equal(parsedUitTitle.university, 'TRƯỜNG ĐẠI HỌC CÔNG NGHỆ THÔNG TIN');
  assert.equal(parsedUitTitle.academic_year, '2023 - 2027');

  // Chuẩn hóa MSSV dính khoảng trắng / nhầm ký tự O, I, l, S, B
  assert.equal(normalizeStudentCode('1811 OO18'), '18110018');
  assert.equal(normalizeStudentCode('SE 2O123I'), 'SE201231');
  assert.equal(normalizeStudentCode('23S2l51B'), '23521518');

  // Không ghi đè tên có dấu bằng tên OCR mất dấu; vẫn cập nhật khi tên cũ là "ABC"
  assert.equal(shouldUpdateStudentName('Nguyễn Thị Thuỳ Trang', 'NGUYÊN THỊ THUY TRANG'), false);
  assert.equal(shouldUpdateStudentName('ABC', 'NGUYỄN VĂN A'), true);
  assert.equal(shouldUpdateStudentName('', 'NGUYỄN VĂN A'), true);
});

test('extractTextFromBuffer: rejects corrupt/non-image buffer with 400 before calling OCR API', async () => {
  await assert.rejects(
    () => extractTextFromBuffer(Buffer.from('not-a-valid-jpeg-file-data')),
    (err) => err && err.statusCode === 400
  );
});

test('extractTextFromBuffer: throws 413 when buffer exceeds OCR_MAX_FILE_SIZE_KB', async () => {
  const oversize = Buffer.alloc((env.OCR_MAX_FILE_SIZE_KB * 1024) + 1);
  await assert.rejects(
    () => extractTextFromBuffer(oversize),
    (err) => err && err.statusCode === 413
  );
});

test('upload.ocr: rejects file exceeding OCR_MAX_FILE_SIZE_KB with LIMIT_FILE_SIZE', async () => {
  const boundary = '----OcrSizeBoundary';
  const oversizeBody = Buffer.alloc((env.OCR_MAX_FILE_SIZE_KB * 1024) + 512, 0x41);
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="card"; filename="big.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const payload = Buffer.concat([head, oversizeBody, tail]);

  const req = Readable.from([payload]);
  req.headers = {
    'content-type': `multipart/form-data; boundary=${boundary}`,
    'content-length': String(payload.length),
  };

  const err = await new Promise((resolve) => {
    upload.ocr.fields([{ name: 'card', maxCount: 1 }])(req, {}, (e) => resolve(e || null));
  });
  assert.ok(err);
  assert.equal(err.code, 'LIMIT_FILE_SIZE');
});
