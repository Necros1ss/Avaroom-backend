/**
 * Seed dữ liệu danh sách trường đại học mẫu (idempotent theo short_name + campus_name)
 * Chạy: node seed_universities.js
 */
require('dotenv').config({ path: __dirname + '/../../.env' });
const { sequelize } = require('../../src/config/database');
const { University } = require('../../src/models');

const UNIVERSITIES = [
  {
    name: 'Đại học Quốc gia TP.HCM - Khu B',
    short_name: 'ĐHQG TP.HCM',
    campus_name: 'KTX Khu B / Làng Đại Học',
    address: 'Đông Hòa, Dĩ An, Bình Dương / Thủ Đức, TP.HCM',
    latitude: 10.8805,
    longitude: 106.7826,
  },
  {
    name: 'Đại học Công nghệ Thông tin TP.HCM',
    short_name: 'UIT',
    campus_name: 'Khu phố 6, Linh Trung',
    address: 'Khu phố 6, P. Linh Trung, TP. Thủ Đức, TP.HCM',
    latitude: 10.8700,
    longitude: 106.8031,
  },
  {
    name: 'Đại học Khoa học Xã hội và Nhân văn TP.HCM',
    short_name: 'USSH',
    campus_name: 'Cơ sở Thủ Đức',
    address: 'Khu phố 6, P. Linh Trung, TP. Thủ Đức, TP.HCM',
    latitude: 10.8725,
    longitude: 106.8020,
  },
  {
    name: 'Đại học Kinh tế - Luật TP.HCM',
    short_name: 'UEL',
    campus_name: 'Cơ sở Linh Xuân',
    address: '669 Quốc lộ 1, P. Linh Xuân, TP. Thủ Đức, TP.HCM',
    latitude: 10.8708,
    longitude: 106.7783,
  },
  {
    name: 'Đại học Quốc tế TP.HCM',
    short_name: 'IU',
    campus_name: 'Cơ sở Thủ Đức',
    address: 'Khu phố 6, P. Linh Trung, TP. Thủ Đức, TP.HCM',
    latitude: 10.8776,
    longitude: 106.8016,
  },
  {
    name: 'Đại học Bách Khoa TP.HCM',
    short_name: 'HCMUT',
    campus_name: 'Cơ sở Lý Thường Kiệt',
    address: '268 Lý Thường Kiệt, Phường 14, Quận 10, TP.HCM',
    latitude: 10.7721,
    longitude: 106.6579,
  },
  {
    name: 'Đại học Khoa học Tự nhiên TP.HCM',
    short_name: 'HCMUS',
    campus_name: 'Cơ sở Nguyễn Văn Cừ',
    address: '227 Nguyễn Văn Cừ, Phường 4, Quận 5, TP.HCM',
    latitude: 10.7626,
    longitude: 106.6822,
  },
  {
    name: 'Đại học Kinh tế TP.HCM',
    short_name: 'UEH',
    campus_name: 'Cơ sở A - Nguyễn Đình Chiểu',
    address: '59C Nguyễn Đình Chiểu, Quận 3, TP.HCM',
    latitude: 10.7834,
    longitude: 106.6946,
  },
  {
    name: 'Đại học Công nghệ TP.HCM',
    short_name: 'HUTECH',
    campus_name: 'Cơ sở Điện Biên Phủ',
    address: '475A Điện Biên Phủ, Phường 25, Bình Thạnh, TP.HCM',
    latitude: 10.8017,
    longitude: 106.7145,
  },
  {
    name: 'Đại học Giao thông Vận tải TP.HCM',
    short_name: 'UTH',
    campus_name: 'Cơ sở Bình Thạnh',
    address: '2 Võ Oanh, Phường 25, Bình Thạnh, TP.HCM',
    latitude: 10.8042,
    longitude: 106.7166,
  },
  {
    name: 'Đại học Công nghiệp TP.HCM',
    short_name: 'IUH',
    campus_name: 'Cơ sở Nguyễn Văn Bảo',
    address: '12 Nguyễn Văn Bảo, Phường 4, Gò Vấp, TP.HCM',
    latitude: 10.8222,
    longitude: 106.6874,
  },
  {
    name: 'Đại học Bách khoa Hà Nội',
    short_name: 'HUST',
    campus_name: 'Cơ sở Giải Phóng',
    address: '1 Đại Cồ Việt, Hai Bà Trưng, Hà Nội',
    latitude: 21.0049,
    longitude: 105.8431,
  },
];

const seedUniversities = async () => {
  try {
    await sequelize.authenticate();
    await sequelize.sync();

    let created = 0;
    for (const uni of UNIVERSITIES) {
      const [, wasCreated] = await University.findOrCreate({
        where: { short_name: uni.short_name, campus_name: uni.campus_name },
        defaults: uni,
      });
      if (wasCreated) created++;
    }

    console.log(`✅ Đã seed universities: ${created} mới, ${UNIVERSITIES.length - created} đã tồn tại.`);
    process.exit(0);
  } catch (error) {
    console.error('❌ Lỗi seed universities:', error.message);
    process.exit(1);
  }
};

seedUniversities();
