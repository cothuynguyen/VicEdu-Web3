import type { Metadata } from 'next';
import Teleprompter from './Teleprompter';

// Công cụ nội bộ: ai có link đều mở được, nhưng không cho Google lập chỉ mục.
export const metadata: Metadata = {
  title: 'Máy nhắc chữ | VicEdu',
  description: 'Dán lời đọc và quay video với chữ chạy ngay dưới ống kính.',
  robots: { index: false, follow: false },
};

export default function Page() {
  return (
    <>
      <style>{'body > header.header, body > footer.footer { display: none; } body > main { padding-top: 0 !important; }'}</style>
      <Teleprompter />
    </>
  );
}
