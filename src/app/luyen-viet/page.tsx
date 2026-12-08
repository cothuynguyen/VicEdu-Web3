import type { Metadata } from 'next';
import PracticeSheets from './PracticeSheets';

const title = 'Phiếu luyện chữ đẹp kèm từ tiếng Anh | VicEdu';
const description = 'Tạo phiếu luyện viết trên vở ô ly đúng kích thước, vừa sửa chữ vừa học từ mới tiếng Anh. Miễn phí, không cần đăng nhập.';

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: '/luyen-viet' },
  openGraph: { title, description, url: '/luyen-viet', siteName: 'VicEdu', locale: 'vi_VN', type: 'website' },
};

// Khi in chỉ giữ lại các tờ phiếu, đúng khổ A4 và không lề.
const printCss = `
@page { size: A4; margin: 0; }
@media print {
  html, body { background: #fff !important; margin: 0 !important; }
  body > header.header, body > footer.footer { display: none !important; }
  body > main { padding: 0 !important; min-height: 0 !important; }
}
`;

export default function Page() {
  return (
    <>
      <style>{printCss}</style>
      <PracticeSheets />
    </>
  );
}
