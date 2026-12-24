import type { Metadata } from 'next';
import Link from 'next/link';
import LuckyWheel from './LuckyWheel';
import styles from './wheel.module.css';

const title = 'Vòng quay may mắn online miễn phí | VicEdu';
const description = 'Nhập danh sách tên và quay chọn ngẫu nhiên cho lớp học, sự kiện, bốc thăm trúng thưởng. Miễn phí, không cần đăng nhập, không quảng cáo.';

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: '/vong-quay-may-man' },
  openGraph: { title, description, url: '/vong-quay-may-man', siteName: 'VicEdu', locale: 'vi_VN', type: 'website' },
};

export default async function Page({ searchParams }: { searchParams: Promise<{ chieu?: string }> }) {
  // ?chieu=1: bản nhúng trong màn chiếu sự kiện (chỉ vòng quay, không có danh sách và phần hướng dẫn)
  const embed = (await searchParams).chieu === '1';
  return (
    <>
      {/* Trang công cụ dùng thanh đầu trang riêng: ẩn menu và chân trang chung của website. */}
      <style>{'body > header.header, body > footer.footer { display: none; } body > main { padding-top: 0 !important; }'}</style>
      <LuckyWheel embed={embed} />
      {!embed && (
      <section className={styles.info}>
        <h2>Cách dùng</h2>
        <ol>
          <li>Gõ hoặc dán danh sách, mỗi dòng một tên.</li>
          <li>Bấm vào vòng quay, nút QUAY hoặc nhấn Ctrl + Enter.</li>
          <li>Xem người may mắn, giữ lại hoặc xóa tên để quay lượt tiếp theo.</li>
        </ol>

        <h2>Câu hỏi thường gặp</h2>
        <details>
          <summary>Kết quả có công bằng không?</summary>
          <p>Mỗi dòng trong danh sách có cơ hội trúng như nhau. Kết quả được chọn bằng bộ sinh số ngẫu nhiên bảo mật của trình duyệt. Một tên xuất hiện nhiều dòng thì có nhiều cơ hội hơn.</p>
        </details>
        <details>
          <summary>Danh sách của tôi được lưu ở đâu?</summary>
          <p>Trên chính trình duyệt của bạn. Trang không gửi danh sách lên máy chủ. Link chia sẻ có chứa danh sách, nên ai nhận được link đều đọc được.</p>
        </details>
        <details>
          <summary>Dán từ Google Sheet được không?</summary>
          <p>Được. Dán 2 cột liền nhau gồm Họ tên, Số điện thoại, trang tự rút gọn thành dạng Ngọc Diệp - 2243. Dán 3 cột gồm Họ tên, Lớp, Số điện thoại sẽ ra Ngọc Diệp - 8A2 - 2243. Bạn vẫn sửa tay được từng dòng sau khi dán.</p>
        </details>

        <div className={styles.promo}>
          <h2>Hệ thống Anh ngữ &amp; Kỹ năng sống VicEdu</h2>
          <p>Trang bị Tiếng Anh và kỹ năng sống để trẻ tự tin phát triển toàn diện.</p>
          <Link href="/" className="btn btn-primary">Tìm hiểu về VicEdu</Link>
        </div>
      </section>
      )}
    </>
  );
}
