# Nguồn mã C++

Các tệp ở đây là phần dùng cho RP-BIT* A5 và SEM-RRT* từ bản benchmark v8.
Bản nguồn RP-BIT ở commit `899e10705551681cfebc32a92e5bac6b69faf919`
được lưu tại [longlong2906/RP-BIT](https://github.com/longlong2906/RP-BIT).

Benchmark v8 bổ sung kiểm tra hình học của dataset, xử lý ô biên của lattice
potential và ghi nhận mốc công bố nghiệm theo ngân sách. SEM-RRT* là bản tái
hiện C++ của dự án. Xem [giấy phép MIT của mã RP-BIT](LICENSE).

`PutnStatic.cpp` và `PutnStatic.hpp` lấy từ bản port tĩnh của benchmark 2.5D.
Phần này chuyển thể bộ lập kế hoạch toàn cục PF-RRT* và mô hình khớp mặt
phẳng voxel từ [PUTN upstream](https://github.com/jianzhuozhuTHU/putn/tree/a12c900d0965a7a7ea3d4bb7408f8ccf3afdafad)
theo [GPL-3.0-only](PUTN_GPL_3.txt). Studio dùng biến thể paper-first với
đám mây địa hình 0,05 m, ngưỡng dốc trong tau theo cấu hình dataset, mục
tiêu gốc của PUTN và kiểm tra hình học chung.
