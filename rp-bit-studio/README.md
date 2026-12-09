# RP-BIT* Studio

Web app bảo vệ đồ án RP-BIT*. Next.js App Router phục vụ ba trang **Mô phỏng**, **Phát lại** và **Kết quả**. Three.js và React Three Fiber dựng địa hình, tuyến đi và robot. FastAPI gọi worker C++17 của benchmark v8 với OMPL 1.7.0.

## Chạy bằng Docker Compose

Từ thư mục `rp-bit-studio`:

```sh
python3 scripts/stage_data.py --source-root /duong/dan/toi/2.5D
docker compose up -d --build
```

Mở [RP-BIT* Studio](http://127.0.0.1:3100). Bản build đầu biên dịch OMPL và worker. Dịch vụ web lắng nghe trên loopback. Dùng `STUDIO_PORT=3102 docker compose up -d` nếu muốn đổi cổng.

`stage_data.py` chuẩn bị ba bản đồ, các trường SEM và các lượt đã kiểm chứng từ workspace 2.5D gốc. Thư mục `data/` được tạo cục bộ và bỏ qua trong Git. Script kiểm tra checksum trường SEM theo từng lượt gốc. Quá trình build Linux tải mã nguồn OMPL 1.7.0 từ upstream và xác minh SHA-256 đã ghim.

## Phát triển trên máy hiện tại

Cần Node.js 22 trở lên, Python 3.12 và worker đã build cho hệ điều hành đang dùng.

```sh
python3 scripts/stage_data.py --source-root /duong/dan/toi/2.5D
python3 -m venv .venv
.venv/bin/python -m pip install -r api/requirements.txt
npm ci
```

Chạy API và frontend ở hai terminal:

```sh
.venv/bin/python -m uvicorn api.main:app --host 127.0.0.1 --port 8790
```

```sh
npm run dev
```

Mở [Studio ở chế độ phát triển](http://127.0.0.1:3000). Đặt `STUDIO_WORKER` trỏ tới worker tương thích đã biên dịch cho hệ điều hành đang dùng, ví dụ `/duong/dan/toi/2.5D/benchmark_25d_design/repo_pair_v8/build/planner_worker`. Có thể xuất biến này trước lệnh chạy Uvicorn. Mặc định API tìm binary bên dưới thư mục `benchmark_25d_design` của checkout.

## Luồng demo và cách đọc kết quả

1. Chọn bản đồ, bấm **Xuất phát** hoặc **Đích**, rồi chọn điểm trên địa hình. Hai ô tọa độ cũng nhập được bằng bàn phím.
2. Bật **Đối chiếu SEM-RRT\*** để tính hai tuyến với cùng bản đồ, tọa độ, seed và ngân sách. Bấm **Tìm đường**.
3. Khi có nghiệm, chọn **Phát robot** để xem chuyển động hoặc chọn **Tìm kiếm** để xem các mốc công bố trong nhật ký. Bấm **F** để chuyển chế độ trình chiếu.

Vòng kiểm tra 0,45 m thuộc cấu hình benchmark v8. Tuyến và robot ở góc nhìn 3D bám theo bề mặt 2.5D, với độ cao phụ thuộc vị trí trên bản đồ. Robot dùng tốc độ minh họa. Bảng đo riêng thời gian tìm kiếm, chiều dài bám mặt địa hình và PRI do bộ đánh giá SEM chung tính. Thời gian chuẩn bị trường dữ liệu đã đóng gói và thời gian kiểm chứng nằm ngoài đồng hồ tìm kiếm.

API chỉ nhận bản đồ trong danh mục. Nó kiểm điểm đầu và đích, chạy từng planner bằng tiến trình riêng có giới hạn thời gian, rồi kiểm tuyến cuối bằng oracle hình học độc lập trước khi trả về. Tab **Phát lại** dùng các lượt benchmark v8 đã lưu. Tab **Kết quả** trích S4, S5 và S7 từ Chương 5 của báo cáo DATN.
