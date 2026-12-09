# RP-BIT* Studio · Demo địa hình 2.5D

Mã nguồn web demo bảo vệ đồ án. Chọn bản đồ và điểm đầu–đích, chạy worker
C++ để tìm đường, rồi xem robot di chuyển trên địa hình 3D. Giao diện
dùng Next.js và React Three Fiber. API FastAPI điều phối RP-BIT* A5 và SEM-RRT*
với OMPL 1.7.0.

- [Ứng dụng và hướng dẫn chạy](rp-bit-studio/README.md)
- [Nguồn và giấy phép của phần C++](benchmark_25d_design/repo_pair_v8/reference/SOURCE.md)

Dữ liệu của ba ca demo được chuẩn bị từ workspace 2.5D gốc bằng
`stage_data.py`. Repo này chứa mã nguồn và cấu hình.
