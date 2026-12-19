# RP-BIT* Studio

Web app bảo vệ đồ án RP-BIT*. Next.js App Router phục vụ ba trang **Mô phỏng**, **Phát lại** và **Kết quả**. Three.js và React Three Fiber dựng địa hình, tuyến đi và robot. FastAPI gọi worker C++17 của benchmark v8 với OMPL 1.7.0.

## Chạy bằng Docker Compose

Từ thư mục `rp-bit-studio`:

```sh
python3 scripts/stage_data.py --source-root /duong/dan/toi/2.5D
docker compose up -d --build
```

Mở [RP-BIT* Studio](http://127.0.0.1:3100). Bản build đầu biên dịch OMPL và worker. Dịch vụ web lắng nghe trên loopback. Dùng `STUDIO_PORT=3102 docker compose up -d` nếu muốn đổi cổng.

`stage_data.py` chuẩn bị 15 bản đồ, trường SEM và các lượt đã kiểm chứng từ benchmark v8 trong workspace 2.5D gốc. Danh mục gồm năm họ địa hình, mỗi họ có một bộ ba Dễ, Vừa và Khó với cùng cặp điểm đầu–đích. Thư mục `data/` được tạo cục bộ và bỏ qua trong Git. Script kiểm tra checksum bản đồ và trường SEM theo từng lượt gốc. Quá trình build Linux tải mã nguồn OMPL 1.7.0 từ upstream và xác minh SHA-256 đã ghim.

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

Mở [Studio ở chế độ phát triển](http://127.0.0.1:3000). Để biên dịch worker của Studio, cần CMake, trình biên dịch C++17, OMPL 1.7.0, Eigen3 và Boost.JSON. Từ `rp-bit-studio` chạy:

```sh
cmake -S docker -B ../benchmark_25d_design/repo_pair_v8/build -DCMAKE_BUILD_TYPE=Release
cmake --build ../benchmark_25d_design/repo_pair_v8/build --parallel
```

API mặc định tìm worker trong thư mục build ở trên. Nếu đặt binary ở chỗ khác, xuất `STUDIO_WORKER` trỏ tới binary mới trước khi chạy Uvicorn.

## Luồng demo và cách đọc kết quả

1. Chọn **Địa hình** và **Độ khó**. Để đổi điểm đầu hoặc đích, bấm **Xuất phát** hoặc **Đích** rồi chọn vị trí trên bản đồ. Các ô tọa độ cũng nhập được bằng bàn phím.
2. Bấm **Tìm đường**. Mặc định Studio chạy RP-BIT\*, SEM-RRT\* và PUTN/PF-RRT\* trên cùng bản đồ, tọa độ, seed và ngân sách tìm kiếm mỗi thuật toán.
3. Khi có nghiệm, chọn **Phát robot** để xem chuyển động hoặc chọn **Tìm kiếm** để xem các mốc công bố trong nhật ký. Bấm **F** để chuyển chế độ trình chiếu.

Chọn **Bảng màu** trên thanh bản đồ để đổi giữa **Tự nhiên 2.5D**, **Cam cổ điển** và **Xanh dịu**. Studio mở lớp Cao độ mặc định. Lựa chọn bảng màu được lưu trong trình duyệt và dùng cho cả hai lớp ở góc nhìn 2D và 3D.

Góc nghiêng 3D dựng từ cao độ gốc, với phép chiếu trực giao, đổ bóng sườn dốc và lưới bám mặt như hình 2.5D. Phần hiển thị nhấn độ nổi của địa hình ở trục đứng. Worker tính tuyến và chỉ số trên bề mặt đỡ của robot.

Ở tab **Mô phỏng**, mở **Tự sinh bản đồ**, chọn họ, chọn độ khó và nhập **Seed địa hình**. Mỗi lần bấm **Sinh bản đồ**, Studio tạo một bản đồ ở mức đã chọn, tự lưu và mở bản đồ đó. Bấm **Chọn bản đồ** để xem trước cao độ, rủi ro và hai điểm, sau đó chọn **Mở để mô phỏng**. Bấm **Lưu bản đồ** để đặt tên cho bản sao độc lập, gồm địa hình, điểm xuất phát và đích, seed, trần thời gian và tùy chọn đối chiếu. Khi mở lại, bấm **Tìm đường** để chạy mới. Để xóa một bản đã lưu hoặc tự sinh, vào **Chọn bản đồ**, chọn bản cần xóa rồi bấm **Xóa bản đồ** và xác nhận. Các bản đồ mẫu được bảo vệ. Các bản đồ tự sinh dùng được với cả ba thuật toán. Docker lưu bản đồ trong volume `generated-maps`. Khi chạy trực tiếp, thư mục mặc định là `data/generated`, có thể đổi bằng `STUDIO_GENERATED`.

Vòng kiểm tra 0,45 m thuộc cấu hình benchmark v8. Tuyến và robot ở góc nhìn 3D bám theo bề mặt 2.5D, với độ cao phụ thuộc vị trí trên bản đồ. Robot dùng tốc độ minh họa. Bảng ghi thời gian tìm kiếm, chiều dài bám mặt địa hình, PRI do bộ đánh giá SEM chung tính và STI (số lần đổi hướng XY trên 30° chia cho chiều dài bám địa hình). Khâu chuẩn bị và kiểm chứng được tính riêng với thời gian tìm kiếm.

API chỉ nhận bản đồ trong danh mục. Nó kiểm điểm đầu và đích, chạy từng planner bằng tiến trình riêng có giới hạn thời gian, rồi kiểm tuyến cuối bằng oracle hình học độc lập trước khi trả về. Tab **Phát lại** dùng các lượt benchmark v8 đã lưu. Tab **Kết quả** trích S4, S5 và S7 từ Chương 5 của báo cáo DATN.
