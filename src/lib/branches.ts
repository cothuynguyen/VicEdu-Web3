// Danh sách 4 cơ sở và bài review tương ứng. Dùng chung cho chân trang, trang chủ,
// khối "Các cơ sở khác" cuối bài và dữ liệu có cấu trúc (JSON-LD).
export type Branch = {
  slug: string;        // slug bài review trong marketing_articles
  name: string;        // tên cơ sở hiển thị
  anchor: string;      // chữ của link (chứa cụm từ tìm kiếm tự nhiên)
  streetAddress: string;
  addressLocality: string;
  addressRegion: string;
  telephone?: string;  // chỉ điền khi đã đối chiếu khớp với hồ sơ Google Maps
  mapsUrl: string;     // link hồ sơ Google Maps của cơ sở (dạng ?cid=)
};

export const BRANCHES: Branch[] = [
  {
    slug: 'review-trung-tam-vicedu-viet-tri',
    mapsUrl: 'https://www.google.com/maps?cid=13200903662350752233',
    name: 'VicEdu Việt Trì',
    anchor: 'Trung tâm tiếng Anh Việt Trì',
    streetAddress: 'Số 10 đường Hùng Quốc Vương',
    addressLocality: 'Việt Trì',
    addressRegion: 'Phú Thọ',
    telephone: '+84967562998', // Sếp chốt 22/12/2026, khớp hồ sơ Google Maps
  },
  {
    slug: 'review-trung-tam-vicedu-tuyen-quang',
    mapsUrl: 'https://www.google.com/maps?cid=16720400257027953623',
    name: 'VicEdu Tuyên Quang',
    anchor: 'Trung tâm tiếng Anh Tuyên Quang',
    streetAddress: 'Số 384 Quang Trung, Tầng 2 Tòa nhà Toàn Thắng',
    addressLocality: 'Tuyên Quang',
    addressRegion: 'Tuyên Quang',
  },
  {
    slug: 'review-trung-tam-vicedu-dan-hoa',
    mapsUrl: 'https://www.google.com/maps?cid=10412423991269948911',
    name: 'VicEdu Dân Hòa',
    anchor: 'Trung tâm tiếng Anh Dân Hòa',
    streetAddress: 'Số 288 Phố Vác, Dân Hòa',
    addressLocality: 'Thanh Oai',
    addressRegion: 'Hà Nội',
  },
  {
    slug: 'review-trung-tam-vicedu-lam-thao',
    mapsUrl: 'https://www.google.com/maps?cid=7287531229098635497',
    name: 'VicEdu Lâm Thao',
    anchor: 'Trung tâm tiếng Anh Lâm Thao',
    streetAddress: 'Số 842 Cầu Hy Sơn',
    addressLocality: 'Lâm Thao',
    addressRegion: 'Phú Thọ',
  },
];

export function branchBySlug(slug: string): Branch | undefined {
  return BRANCHES.find((b) => b.slug === slug);
}
