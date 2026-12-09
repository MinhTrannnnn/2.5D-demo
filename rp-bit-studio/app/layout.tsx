import type { Metadata } from 'next';
import { Nav } from '../components/Nav';
import './studio.css';

export const metadata: Metadata = {
  title: { default: 'RP-BIT* Studio', template: '%s · RP-BIT* Studio' },
  description: 'Mô phỏng robot 2.5D và chạy RP-BIT* trực tiếp trên địa hình có rủi ro.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="vi">
    <body>
      <Nav/>
      <main className="shell site-main">{children}</main>
      <footer className="shell site-footer">
        <span>Nguyễn Hải Long và Trần Quang Minh · E22TTNT</span>
        <span>Học viện Công nghệ Bưu chính Viễn thông</span>
      </footer>
    </body>
  </html>;
}
