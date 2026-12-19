# RP-BIT* Studio · Demo tìm đường trên địa hình 2.5D

Web demo cho đồ án tốt nghiệp RP-BIT*. RP-BIT* (Risk-Potential BIT*) là thuật toán tìm đường cho robot trên bản đồ
địa hình 2.5D, tức bản đồ cho biết độ cao z = H(x, y) tại mỗi điểm (x, y). Thuật toán tìm đường vừa ngắn vừa ít rủi ro,
dựa trên BIT* của thư viện OMPL. Mã nguồn và kết quả thí nghiệm của thuật toán nằm ở
[longlong2906/RP-BIT](https://github.com/longlong2906/RP-BIT).

Studio cho phép chọn bản đồ, đặt điểm xuất phát và đích, chạy thuật toán bằng chương trình C++ thật, rồi xem đường đi
và robot di chuyển trên địa hình 3D. Mỗi lượt chạy so sánh ba thuật toán trên cùng bản đồ, cùng seed và cùng giới hạn thời gian:

- **RP-BIT\***: thuật toán của đồ án;
- **SEM-RRT\***: baseline chính, chạy bằng bản tái dựng C++ của dự án;
- **PUTN / PF-RRT\***: bộ lập kế hoạch toàn cục chuyển thể từ [PUTN](https://github.com/jianzhuozhuTHU/putn).

## Giao diện

### Mô phỏng: tìm đường và xem trên địa hình 3D

![Trang Mô phỏng, góc nhìn nghiêng 3D với đường đi của ba thuật toán](docs/images/mo-phong-3d.png)

Chọn **Địa hình** và **Độ khó**, đặt **Xuất phát** và **Đích**, rồi bấm **Tìm đường**. Bảng **Kết quả lượt chạy** bên phải
ghi cho từng thuật toán:

- **Chiều dài**: chiều dài đường đo trên mặt địa hình (m);
- **Rủi ro PRI**: rủi ro trung bình dọc đường;
- **STI**: số lần đổi hướng lớn hơn 30° trên mỗi mét;
- **Dừng sau**: thời gian tìm kiếm tới khi thuật toán tự dừng.

Bấm **Phát robot** để xem robot đi theo đường, hoặc **Tìm kiếm** để xem các nghiệm thuật toán tìm được theo thời gian.

### Lớp rủi ro, nhìn từ trên

![Lớp rủi ro nhìn từ trên: vùng tối là ô bị chặn, màu vàng là rủi ro cao](docs/images/mo-phong-rui-ro.png)

Thanh công cụ của bản đồ đổi giữa góc nhìn **Góc nghiêng**, **Từ trên**, **2D** và giữa lớp **Cao độ**, **Rủi ro**.
Ô màu tối là ô robot không được đi qua.

### Phát lại các lượt benchmark đã lưu

![Trang Phát lại một lượt benchmark v8](docs/images/phat-lai.png)

Trang **Phát lại** mở các lượt benchmark v8 đã chạy và kiểm chứng trước, nên xem được mà không cần chạy lại thuật toán.

### Kết quả thí nghiệm

![Trang Kết quả với số liệu S4, S5, S7](docs/images/ket-qua.png)

Trang **Kết quả** trích số liệu của các bộ đánh giá S4, S5 và S7 từ Chương 5 của báo cáo đồ án.

## Cấu trúc repo

| Thư mục | Nội dung |
|---|---|
| [rp-bit-studio/](rp-bit-studio/) | Web app: frontend Next.js + React Three Fiber, API FastAPI, Docker Compose. |
| [rp-bit-lab/](rp-bit-lab/) | Mô-đun TypeScript dùng chung cho Studio: kiểu dữ liệu địa hình, dựng lưới địa hình, mô hình robot. |
| [benchmark_25d_design/](benchmark_25d_design/) | Mã C++ của benchmark v8: RP-BIT\* A5, SEM-RRT\*, PUTN và worker mà API gọi. |

## Chạy nhanh bằng Docker

Cần Docker và workspace 2.5D gốc (chứa dữ liệu benchmark). Từ thư mục `rp-bit-studio`:

```sh
python3 scripts/stage_data.py --source-root /duong/dan/toi/2.5D
docker compose up -d --build
```

Sau đó mở <http://127.0.0.1:3100>. Lần build đầu biên dịch OMPL và worker C++ nên mất một lúc.
`stage_data.py` chuẩn bị 15 bản đồ demo vào `rp-bit-studio/data/`. Thư mục này không có trong Git.

Cách chạy không dùng Docker (API và frontend chạy riêng) và hướng dẫn đầy đủ nằm trong
[rp-bit-studio/README.md](rp-bit-studio/README.md).

## Giấy phép

- Mã RP-BIT\* và SEM-RRT\*: MIT, xem [SOURCE.md](benchmark_25d_design/repo_pair_v8/reference/SOURCE.md).
- `PutnStatic.cpp` và `PutnStatic.hpp` chuyển thể từ PUTN nên theo
  [GPL-3.0-only](benchmark_25d_design/repo_pair_v8/reference/PUTN_GPL_3.txt).

## Tác giả

Nguyễn Hải Long và Trần Quang Minh, lớp E22TTNT, Học viện Công nghệ Bưu chính Viễn thông (PTIT).
