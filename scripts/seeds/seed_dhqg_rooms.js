/**
 * Seed 20 phòng trọ thực tế khu vực lân cận Khu Đô thị Đại học Quốc gia TP.HCM (Làng ĐH Thủ Đức).
 * Idempotent: kiểm tra theo title, chạy lại không tạo trùng.
 */
const { sequelize } = require('../../src/config/database');
const { User, Room, RoomImage, Amenity } = require('../../src/models');

const IMAGES = [
  'https://images.unsplash.com/photo-1522708323590-d24dbb6b0267?w=800',
  'https://images.unsplash.com/photo-1555854877-bab0e564b8d5?w=800',
  'https://images.unsplash.com/photo-1502672260266-1c1ef2d93688?w=800',
  'https://images.unsplash.com/photo-1540518614846-7eded433c457?w=800',
  'https://images.unsplash.com/photo-1484154218962-a197022b5858?w=800',
  'https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?w=800',
  'https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?w=800',
  'https://images.unsplash.com/photo-1595526114035-0d45ed16cfbf?w=800',
];

const ROOMS = [
  {
    title: 'Phòng trọ có gác lửng sát cổng ĐH CNTT (UIT) - KĐT ĐHQG',
    description: 'Phòng mới sơn sạch sẽ, có gác cao 1.7m, WC riêng, kệ bếp nấu ăn, wifi tốc độ cao, camera an ninh 24/7. Đi bộ 5 phút tới ĐH Công nghệ Thông tin (UIT).',
    room_type: 'PRIVATE_ROOM',
    price: 2500000, deposit: 2500000, electricity_cost: 3500, water_cost: 80000, internet_cost: 70000, parking_fee: 80000,
    area_sqm: 20, max_occupants: 2,
    province: 'TP. Hồ Chí Minh', district: 'Thủ Đức', ward: 'Phường Linh Trung',
    street_address: '18 Đường số 6, Khu phố 6', latitude: 10.8708, longitude: 106.8024,
    amenityIds: [1, 3],
  },
  {
    title: 'Studio ban công thoáng mát gần ĐH Khoa học Tự nhiên CS2',
    description: 'Căn hộ studio full nội thất cơ bản: máy lạnh inverter, tủ lạnh, giường nệm, bàn học. Giờ giấc tự do bằng khóa vân tay, hầm xe rộng.',
    room_type: 'MINI_APARTMENT',
    price: 3800000, deposit: 3800000, electricity_cost: 3800, water_cost: 100000, internet_cost: 100000, parking_fee: 100000,
    area_sqm: 28, max_occupants: 2,
    province: 'TP. Hồ Chí Minh', district: 'Thủ Đức', ward: 'Phường Linh Trung',
    street_address: '45/12 Đường số 17, Khu phố 6', latitude: 10.8742, longitude: 106.7989,
    amenityIds: [1, 2, 3],
  },
  {
    title: 'Phòng trọ sinh viên giá rẻ gần KTX Khu B ĐHQG',
    description: 'Phòng thoáng có cửa sổ lớn đón gió, không chung chủ, chỗ phơi đồ riêng, gần chợ đêm Làng Đại học và trạm xe buýt 19, 33, 53.',
    room_type: 'PRIVATE_ROOM',
    price: 1900000, deposit: 1900000, electricity_cost: 3500, water_cost: 70000, internet_cost: 50000, parking_fee: 50000,
    area_sqm: 16, max_occupants: 2,
    province: 'Bình Dương', district: 'Dĩ An', ward: 'Phường Đông Hòa',
    street_address: '102/5 Đường Trần Hưng Đạo nối dài', latitude: 10.8824, longitude: 106.7831,
    amenityIds: [1, 3],
  },
  {
    title: 'Ký túc xá tư nhân máy lạnh 24/24 gần ĐH Bách Khoa CS2',
    description: 'Giường tầng có rèm riêng tư, tủ đồ khóa riêng, máy lạnh bật cả ngày, máy giặt sấy miễn phí, khu sinh hoạt chung yên tĩnh để học bài.',
    room_type: 'DORMITORY',
    price: 1350000, deposit: 1350000, electricity_cost: 0, water_cost: 0, internet_cost: 0, parking_fee: 50000,
    area_sqm: 35, max_occupants: 6,
    province: 'Bình Dương', district: 'Dĩ An', ward: 'Phường Đông Hòa',
    street_address: '64 Đường Mạc Đĩnh Chi, Khu phố Tân Lập', latitude: 10.8809, longitude: 106.8058,
    amenityIds: [1, 2, 3],
  },
  {
    title: 'Chung cư mini mới xây đường Võ Văn Ngân - gần ĐH Quốc tế (IU)',
    description: 'Tòa nhà có thang máy, máy lạnh mới, bếp từ âm, ban công phơi đồ rộng. Di chuyển 7 phút tới ĐH Quốc tế (IU) và ĐH KHXH&NV.',
    room_type: 'MINI_APARTMENT',
    price: 4400000, deposit: 4400000, electricity_cost: 3800, water_cost: 100000, internet_cost: 100000, parking_fee: 120000,
    area_sqm: 32, max_occupants: 3,
    province: 'TP. Hồ Chí Minh', district: 'Thủ Đức', ward: 'Phường Linh Trung',
    street_address: '210/8 Hoàng Diệu 2', latitude: 10.8589, longitude: 106.7685,
    amenityIds: [1, 2, 3],
  },
  {
    title: 'Phòng trọ mới xây sát ĐH Kinh tế - Luật (UEL) Quốc lộ 1K',
    description: 'Khu trọ an ninh, cửa vân tay 2 lớp, có gác đúc chắc chắn, kệ bếp đá hoa cương. Đi bộ 3 phút sang ĐH Kinh tế - Luật (UEL).',
    room_type: 'PRIVATE_ROOM',
    price: 2800000, deposit: 2800000, electricity_cost: 3500, water_cost: 80000, internet_cost: 80000, parking_fee: 80000,
    area_sqm: 22, max_occupants: 2,
    province: 'TP. Hồ Chí Minh', district: 'Thủ Đức', ward: 'Phường Linh Xuân',
    street_address: '669/14 Quốc lộ 1K', latitude: 10.8726, longitude: 106.7782,
    amenityIds: [1, 2, 3],
  },
  {
    title: 'Phòng có máy lạnh, cửa sổ trời gần chợ Linh Trung',
    description: 'Khu dân cư yên tĩnh, gần nhiều quán ăn sinh viên, siêu thị tiện lợi 24h. Phòng đã trang bị sẵn máy lạnh, tủ quần áo và bàn làm việc.',
    room_type: 'PRIVATE_ROOM',
    price: 3100000, deposit: 3100000, electricity_cost: 3500, water_cost: 90000, internet_cost: 80000, parking_fee: 100000,
    area_sqm: 24, max_occupants: 2,
    province: 'TP. Hồ Chí Minh', district: 'Thủ Đức', ward: 'Phường Linh Trung',
    street_address: '88 Đường số 8, Khu phố 3', latitude: 10.8655, longitude: 106.7876,
    amenityIds: [1, 2, 3],
  },
  {
    title: 'Phòng ở ghép nữ sạch sẽ gần KTX Khu A ĐHQG',
    description: 'Phòng rộng 26m² có máy lạnh, tủ lạnh, bếp nấu ăn thoải mái, chỉ tuyển nữ sinh viên ngăn nắp. Cách KTX Khu A chỉ 400m.',
    room_type: 'SHARED_ROOM',
    price: 1500000, deposit: 1500000, electricity_cost: 3500, water_cost: 70000, internet_cost: 50000, parking_fee: 50000,
    area_sqm: 26, max_occupants: 3,
    province: 'TP. Hồ Chí Minh', district: 'Thủ Đức', ward: 'Phường Linh Trung',
    street_address: '12/4 Đường Tạ Quang Bửu nối dài, Khu phố 6', latitude: 10.8768, longitude: 106.8051,
    amenityIds: [1, 2, 3],
  },
  {
    title: 'Nhà nguyên căn 2PN cho nhóm sinh viên 4-5 bạn gần Làng ĐH',
    description: 'Nhà 1 trệt 1 lầu, 2 phòng ngủ máy lạnh, 2 WC, phòng khách và bếp rộng rãi, sân để được 5 xe máy. Rất tiết kiệm khi ở nhóm.',
    room_type: 'WHOLE_HOUSE',
    price: 6800000, deposit: 6800000, electricity_cost: 3000, water_cost: 60000, internet_cost: 150000, parking_fee: 0,
    area_sqm: 60, max_occupants: 5,
    province: 'Bình Dương', district: 'Dĩ An', ward: 'Phường Đông Hòa',
    street_address: '27 Đường số 9, Khu phố Tân Hòa', latitude: 10.8845, longitude: 106.7918,
    amenityIds: [1, 2, 3],
  },
  {
    title: 'Phòng trọ mới 100% gần Suối Tiên & tuyến Metro số 1',
    description: 'Cách ga Metro Suối Tiên 600m, thuận tiện đi cả Làng Đại học lẫn trung tâm Quận 1. Có thang máy, hầm giữ xe, máy giặt chung.',
    room_type: 'MINI_APARTMENT',
    price: 4100000, deposit: 4100000, electricity_cost: 3800, water_cost: 100000, internet_cost: 100000, parking_fee: 100000,
    area_sqm: 27, max_occupants: 2,
    province: 'TP. Hồ Chí Minh', district: 'Thủ Đức', ward: 'Phường Tân Phú',
    street_address: '154 Đường Nam Cao', latitude: 10.8618, longitude: 106.8079,
    amenityIds: [1, 2, 3],
  },
  {
    title: 'Phòng trọ giá sinh viên đường Lê Văn Chí - gần ĐH SPKT & ĐHQG',
    description: 'Phòng có gác gỗ, WC trong phòng, giờ giấc tự do, chủ trọ thân thiện. Thuận tiện bắt bus lên Khu Đô thị ĐHQG chỉ 10 phút.',
    room_type: 'PRIVATE_ROOM',
    price: 2200000, deposit: 2200000, electricity_cost: 3500, water_cost: 80000, internet_cost: 60000, parking_fee: 60000,
    area_sqm: 18, max_occupants: 2,
    province: 'TP. Hồ Chí Minh', district: 'Thủ Đức', ward: 'Phường Linh Trung',
    street_address: '72/9 Lê Văn Chí', latitude: 10.8594, longitude: 106.7749,
    amenityIds: [1, 3],
  },
  {
    title: 'Duplex mini có gác cao, full nội thất sát ĐH KHXH&NV CS2',
    description: 'Thiết kế duplex trẻ trung, cửa kính lớn cực sáng, sẵn máy lạnh, tủ lạnh, nệm, kệ bếp. Đi xe 3 phút tới ĐH Nhân Văn CS2.',
    room_type: 'MINI_APARTMENT',
    price: 4600000, deposit: 4600000, electricity_cost: 3800, water_cost: 100000, internet_cost: 100000, parking_fee: 120000,
    area_sqm: 30, max_occupants: 3,
    province: 'TP. Hồ Chí Minh', district: 'Thủ Đức', ward: 'Phường Linh Trung',
    street_address: '33 Đường số 14, Khu phố 6', latitude: 10.8719, longitude: 106.8005,
    amenityIds: [1, 2, 3],
  },
  {
    title: 'Phòng trọ sạch sẽ đường Nguyễn Hữu Cảnh - Dĩ An gần KTX Khu B',
    description: 'Hẻm xe hơi rộng rãi, không ngập nước, có chỗ để xe miễn phí, wifi riêng từng tầng. Phù hợp sinh viên năm 1-4 Làng Đại học.',
    room_type: 'PRIVATE_ROOM',
    price: 2100000, deposit: 2100000, electricity_cost: 3500, water_cost: 70000, internet_cost: 50000, parking_fee: 0,
    area_sqm: 19, max_occupants: 2,
    province: 'Bình Dương', district: 'Dĩ An', ward: 'Phường Đông Hòa',
    street_address: '19/3 Nguyễn Hữu Cảnh', latitude: 10.8862, longitude: 106.7872,
    amenityIds: [1, 3],
  },
  {
    title: 'Sleepbox cao cấp gần Nhà Văn hóa Sinh viên ĐHQG',
    description: 'Mô hình sleepbox hiện đại, điều hòa trung tâm, bàn học riêng, tủ đồ lớn, dọn vệ sinh hàng ngày. Cách Nhà Văn hóa Sinh viên 5 phút.',
    room_type: 'DORMITORY',
    price: 1650000, deposit: 1650000, electricity_cost: 0, water_cost: 0, internet_cost: 0, parking_fee: 60000,
    area_sqm: 40, max_occupants: 8,
    province: 'Bình Dương', district: 'Dĩ An', ward: 'Phường Đông Hòa',
    street_address: '55 Đường Vành Đai ĐHQG', latitude: 10.8779, longitude: 106.7981,
    amenityIds: [1, 2, 3],
  },
  {
    title: 'Phòng trọ có ban công đường số 11 Linh Xuân - gần UEL',
    description: 'Phòng lầu 2 có ban công riêng phơi đồ, gió mát cả ngày, WC khép kín, không chung chủ, ra vào bằng thẻ từ.',
    room_type: 'PRIVATE_ROOM',
    price: 2650000, deposit: 2650000, electricity_cost: 3500, water_cost: 80000, internet_cost: 70000, parking_fee: 70000,
    area_sqm: 21, max_occupants: 2,
    province: 'TP. Hồ Chí Minh', district: 'Thủ Đức', ward: 'Phường Linh Xuân',
    street_address: '41 Đường số 11', latitude: 10.8749, longitude: 106.7724,
    amenityIds: [1, 3],
  },
  {
    title: 'Căn hộ 1PN tách bếp đường Man Thiện - gần Khu Công nghệ cao & ĐHQG',
    description: 'Phòng ngủ tách biệt phòng khách & bếp, có máy lạnh, máy nước nóng, ban công rộng. Rất hợp sinh viên thực tập Khu Công nghệ cao.',
    room_type: 'MINI_APARTMENT',
    price: 4900000, deposit: 4900000, electricity_cost: 3800, water_cost: 100000, internet_cost: 100000, parking_fee: 100000,
    area_sqm: 36, max_occupants: 3,
    province: 'TP. Hồ Chí Minh', district: 'Thủ Đức', ward: 'Phường Hiệp Phú',
    street_address: '98/6 Man Thiện', latitude: 10.8498, longitude: 106.7871,
    amenityIds: [1, 2, 3],
  },
  {
    title: 'Phòng ở ghép nam yên tĩnh gần ĐH Bách Khoa & UIT',
    description: 'Phòng có sẵn máy lạnh, bàn học, tủ đồ, wifi mạnh ổn định cho dân IT. Cần thêm 1 bạn nam sinh viên hòa đồng, không hút thuốc.',
    room_type: 'SHARED_ROOM',
    price: 1450000, deposit: 1450000, electricity_cost: 3500, water_cost: 70000, internet_cost: 50000, parking_fee: 50000,
    area_sqm: 24, max_occupants: 2,
    province: 'Bình Dương', district: 'Dĩ An', ward: 'Phường Đông Hòa',
    street_address: '115 Đường Tân Lập', latitude: 10.8794, longitude: 106.8036,
    amenityIds: [1, 2, 3],
  },
  {
    title: 'Phòng trọ mới xây có thang máy đường Kha Vạn Cân - Linh Trung',
    description: 'Phòng thiết kế hiện đại, kệ bếp dưới + tủ bếp trên, cửa sổ thoáng, bảo vệ trông xe 24/24. Gần chợ Thủ Đức và tuyến bus lên ĐHQG.',
    room_type: 'PRIVATE_ROOM',
    price: 3300000, deposit: 3300000, electricity_cost: 3500, water_cost: 90000, internet_cost: 80000, parking_fee: 100000,
    area_sqm: 25, max_occupants: 2,
    province: 'TP. Hồ Chí Minh', district: 'Thủ Đức', ward: 'Phường Linh Trung',
    street_address: '1024/7 Kha Vạn Cân', latitude: 10.8612, longitude: 106.7642,
    amenityIds: [1, 2, 3],
  },
  {
    title: 'Nhà nguyên căn mini 1 trệt 1 lửng hẻm xe máy gần chợ Đông Hòa',
    description: 'Không gian riêng tư hoàn toàn, có sân nhỏ để xe, bếp rộng nấu ăn thoải mái, phù hợp nhóm 3-4 sinh viên ĐHQG.',
    room_type: 'WHOLE_HOUSE',
    price: 5500000, deposit: 5500000, electricity_cost: 3000, water_cost: 60000, internet_cost: 120000, parking_fee: 0,
    area_sqm: 48, max_occupants: 4,
    province: 'Bình Dương', district: 'Dĩ An', ward: 'Phường Đông Hòa',
    street_address: '84/12 Đường Trần Quốc Toản', latitude: 10.8881, longitude: 106.7944,
    amenityIds: [1, 3],
  },
  {
    title: 'Phòng trọ cửa sổ view công viên gần Hồ Đá Làng Đại học',
    description: 'Không khí trong lành, yên tĩnh, có gác lửng, máy lạnh, WC riêng sạch đẹp. Đi xe 4 phút tới Hồ Đá và các trường thành viên ĐHQG.',
    room_type: 'PRIVATE_ROOM',
    price: 2950000, deposit: 2950000, electricity_cost: 3500, water_cost: 80000, internet_cost: 70000, parking_fee: 70000,
    area_sqm: 23, max_occupants: 2,
    province: 'Bình Dương', district: 'Dĩ An', ward: 'Phường Đông Hòa',
    street_address: '29 Đường số 3, Khu phố Tân Lập', latitude: 10.8832, longitude: 106.7996,
    amenityIds: [1, 2, 3],
  },
];

(async () => {
  try {
    await sequelize.authenticate();
    const landlord = (await User.findOne({ where: { email: 'chutro@gmail.com' } }))
      || (await User.findOne({ where: { role: 'LANDLORD', status: 'ACTIVE' } }));
    if (!landlord) {
      throw new Error('Không tìm thấy tài khoản LANDLORD nào trong DB');
    }

    const existingAmenities = await Amenity.findAll({ attributes: ['id'] });
    const validAmenityIds = new Set(existingAmenities.map((a) => Number(a.id)));

    let createdCount = 0;
    let skippedCount = 0;

    for (let i = 0; i < ROOMS.length; i++) {
      const item = ROOMS[i];
      const existing = await Room.findOne({ where: { title: item.title } });
      if (existing) {
        skippedCount++;
        continue;
      }

      const { amenityIds, ...roomData } = item;
      const room = await Room.create({
        ...roomData,
        landlord_id: landlord.id,
        room_status: 'AVAILABLE',
        approval_status: 'APPROVED',
        is_featured: i < 4,
      });

      const img1 = IMAGES[i % IMAGES.length];
      const img2 = IMAGES[(i + 3) % IMAGES.length];
      await RoomImage.bulkCreate([
        { room_id: room.id, image_url: img1, is_cover: true, display_order: 0 },
        { room_id: room.id, image_url: img2, is_cover: false, display_order: 1 },
      ]);

      const validIds = (amenityIds || []).filter((id) => validAmenityIds.has(id));
      if (validIds.length > 0) {
        await room.setAmenities(validIds);
      }
      createdCount++;
    }

    const total = await Room.count();
    console.log(`✅ Đã thêm ${createdCount} phòng mới (bỏ qua ${skippedCount} phòng đã tồn tại). Tổng phòng hiện có: ${total}`);
    process.exit(0);
  } catch (err) {
    console.error('❌ Lỗi seed phòng trọ ĐHQG:', err);
    process.exit(1);
  }
})();
