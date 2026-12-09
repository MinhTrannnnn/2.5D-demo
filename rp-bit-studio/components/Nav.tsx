'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const pages = [
  { path: '/', label: 'Mô phỏng' },
  { path: '/replay', label: 'Phát lại' },
  { path: '/results', label: 'Kết quả' },
];

export function Nav() {
  const current = usePathname();
  return <header className="site-header">
    <div className="shell header-inner">
      <Link className="brand" href="/" aria-label="RP-BIT Studio, trang mô phỏng">
        <span className="brand-mark" aria-hidden="true"><i/><i/><i/></span>
        <span>RP-BIT<span className="brand-star">*</span> <span className="brand-studio">Studio</span></span>
      </Link>
      <nav aria-label="Điều hướng">
        {pages.map(page => <Link key={page.path} href={page.path}
          aria-current={current === page.path ? 'page' : undefined}>{page.label}</Link>)}
      </nav>
      <span className="institution">PTIT <i/> Đồ án tốt nghiệp</span>
    </div>
  </header>;
}
