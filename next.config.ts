import type { NextConfig } from "next";

// Trang xem ảnh sự kiện (đám cưới, giải chạy, họp lớp...) nằm trên kho Cloudflare R2.
// Link gửi khách dùng tên miền VicEdu: viceduvn.com/anh/<mã>/index.html (Zalo chặn tên miền r2.dev).
const KHO_ANH = "https://pub-cfe5401650ca4a94acc501ae380fe7d3.r2.dev";

const nextConfig: NextConfig = {
  async rewrites() {
    return [{ source: "/anh/:path*", destination: `${KHO_ANH}/:path*` }];
  },
  async headers() {
    // Album chỉ dành cho người có link: không cho công cụ tìm kiếm lập chỉ mục
    return [{ source: "/anh/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }];
  },
};

export default nextConfig;
