import type { Metadata } from 'next';
import Script from 'next/script';
import PracticeSheets from './PracticeSheets';

// Mã Pixel của VicEdu, cùng mã đang dùng ở các bài viết. Đây là mã công khai, không phải khóa bí mật.
const PIXEL_ID = '1218651326398645';
const pixelCode = `
!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window, document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '${PIXEL_ID}');
fbq('track', 'PageView');
`;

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
      <Script id="fb-pixel-luyen-viet" strategy="afterInteractive">{pixelCode}</Script>
      <PracticeSheets />
    </>
  );
}
