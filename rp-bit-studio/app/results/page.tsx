import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Kết quả' };

function TimeChart({ rows }: { rows: { label: string; value: number; color: string; printed: string }[] }) {
  const top = Math.max(...rows.map(row => row.value));
  return <div className="time-chart">
    {rows.map(row => <div key={row.label} className="time-row">
      <span>{row.label}</span><strong>{row.printed} s</strong>
      <div className="bar-track" aria-hidden="true"><i style={{ width: `${row.value / top * 100}%`, backgroundColor: row.color }}/></div>
    </div>)}
  </div>;
}

export default function ResultsPage() {
  return <>
    <div className="page-intro">
      <div>
        <p className="section-kicker"><i/>SỐ LIỆU BÁO CÁO DATN</p>
        <h1>Đánh giá RP-BIT* trên địa hình 2.5D</h1>
        <p>So sánh trên các bộ thử nghiệm đã đăng ký trước và bản đồ chưa dùng khi phát triển.</p>
      </div>
    </div>
    <div className="study-summary">
      <div><strong>7</strong><span>bộ S1–S7</span></div>
      <div><strong>350</strong><span>bản đồ held-out</span></div>
      <div><strong>8.900</strong><span>lượt chạy</span></div>
    </div>
    <div className="study-cards">
      <article className="panel study-card">
        <span className="study-label purple">S7 · Risk potential</span>
        <h2>Tắt riêng potential làm tăng thời gian dừng</h2>
        <strong className="study-number sem-text">1,56×</strong>
        <TimeChart rows={[
          { label: 'Bật potential', value: 1.082, printed: '1,082', color: '#007e72' },
          { label: 'Tắt potential', value: 1.694, printed: '1,694', color: '#6941bd' },
        ]}/>
        <p>Hai nhánh cùng tắt nghiệm mồi. Chất lượng cuối của nhánh bật đạt biên không kém đã đăng ký.</p>
      </article>
      <article className="panel study-card">
        <span className="study-label amber">S4 · Đánh đổi chiều dài</span>
        <h2>Tiêu chí chiều dài đường chưa đạt</h2>
        <strong className="study-number amber-text">+1,72%</strong>
        <p>Chiều dài gộp của RP-BIT* so với SEM-RRT*. Bảng ghi hai bản đồ đóng góp lớn nhất.</p>
        <table className="metrics study-table"><thead><tr><th scope="col">Seed</th><th scope="col">Chiều dài</th><th scope="col">PRI</th><th scope="col">J₃₀</th></tr></thead>
          <tbody><tr><th scope="row">141010</th><td>+55,3%</td><td>−44,4%</td><td>−0,43%</td></tr>
            <tr><th scope="row">141007</th><td>+52,2%</td><td>−45,9%</td><td>−2,05%</td></tr></tbody></table>
      </article>
      <article className="panel study-card">
        <span className="study-label teal">S5 · So sánh lưới</span>
        <h2>Grid + RP-Refine dừng sớm hơn</h2>
        <strong className="study-number rp-text">4,71×</strong>
        <TimeChart rows={[
          { label: 'Grid + RP-Refine', value: .169, printed: '0,169', color: '#6941bd' },
          { label: 'RP-BIT*', value: .798, printed: '0,798', color: '#007e72' },
        ]}/>
        <p>Hai nhánh có đường an toàn ở 250/250 lượt. So sánh chất lượng chưa có kết luận theo tiêu chí đã đăng ký.</p>
      </article>
    </div>
    <p className="study-source">Nguồn số liệu là Chương 5 của báo cáo DATN. Các tỉ số dùng thời gian dừng trung bình.</p>
  </>;
}
