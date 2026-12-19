# syntax=docker/dockerfile:1
FROM ubuntu:24.04 AS native
ARG BUILD_JOBS=4
RUN apt-get update && apt-get install -y --no-install-recommends     cmake ninja-build g++ libeigen3-dev libboost-json-dev libboost-filesystem-dev     libboost-program-options-dev libboost-serialization-dev libboost-system-dev     && rm -rf /var/lib/apt/lists/*
ADD --checksum=sha256:e2e2700dfb0b4c2d86e216736754dd1b316bd6a46cc8818e1ffcbce4a388aca9 https://codeload.github.com/ompl/ompl/tar.gz/refs/tags/1.7.0 /tmp/ompl.tar.gz
RUN mkdir /ompl && tar -xzf /tmp/ompl.tar.gz -C /ompl --strip-components=1     && cmake -S /ompl -B /tmp/ompl-build -G Ninja -DCMAKE_BUILD_TYPE=Release       -DCMAKE_INSTALL_LIBDIR=lib -DOMPL_REGISTRATION=OFF -DOMPL_BUILD_TESTS=OFF       -DOMPL_BUILD_DEMOS=OFF -DOMPL_BUILD_PYBINDINGS=OFF -DOMPL_BUILD_PYTESTS=OFF     && cmake --build /tmp/ompl-build --parallel "$BUILD_JOBS"     && cmake --install /tmp/ompl-build
WORKDIR /native
COPY rp-bit-studio/docker/CMakeLists.txt rp-bit-studio/docker/
COPY benchmark_25d_design/cpp/geometry.hpp benchmark_25d_design/cpp/
COPY benchmark_25d_design/repo_pair_v8/planner_worker.cpp benchmark_25d_design/repo_pair_v8/
COPY benchmark_25d_design/repo_pair_v8/reference/src benchmark_25d_design/repo_pair_v8/reference/src
COPY benchmark_25d_design/repo_pair_v8/reference/include benchmark_25d_design/repo_pair_v8/reference/include
RUN cmake -S rp-bit-studio/docker -B /tmp/worker-build -G Ninja -DCMAKE_BUILD_TYPE=Release     && cmake --build /tmp/worker-build --parallel "$BUILD_JOBS"

FROM ubuntu:24.04 AS api
RUN apt-get update && apt-get install -y --no-install-recommends python3-venv     libboost-filesystem1.83.0 libboost-program-options1.83.0 libboost-serialization1.83.0 libboost-system1.83.0     && rm -rf /var/lib/apt/lists/*
COPY --from=native /usr/local/lib/libompl.so* /usr/local/lib/
COPY --from=native /tmp/worker-build/planner_worker /usr/local/bin/planner_worker
COPY benchmark_25d_design/repo_pair_v8/reference/PUTN_GPL_3.txt benchmark_25d_design/repo_pair_v8/reference/LICENSE benchmark_25d_design/repo_pair_v8/reference/SOURCE.md /usr/share/doc/planner_worker/
RUN ldconfig && useradd --system --create-home studio && install -d -o studio -g studio /app/generated
WORKDIR /app
COPY rp-bit-studio/api/requirements.txt /tmp/requirements.txt
RUN python3 -m venv /opt/env && /opt/env/bin/pip install --no-cache-dir -r /tmp/requirements.txt
COPY rp-bit-studio/api /app/api
COPY benchmark_25d_design/bench25d /app/benchmark/bench25d
COPY benchmark_25d_design/repo_pair_v8/__init__.py benchmark_25d_design/repo_pair_v8/common_oracle.py /app/benchmark/repo_pair_v8/
COPY benchmark_25d_design/repo_pair_v8/reference/tools/native_paper_v3_sem_evaluator.py benchmark_25d_design/repo_pair_v8/reference/tools/rp_bit_a5_field.py benchmark_25d_design/repo_pair_v8/reference/tools/safe_length_field.py /app/benchmark/repo_pair_v8/reference/tools/
ENV STUDIO_BENCH=/app/benchmark STUDIO_DATA=/app/data STUDIO_GENERATED=/app/generated STUDIO_WORKER=/usr/local/bin/planner_worker PYTHONDONTWRITEBYTECODE=1
USER studio
EXPOSE 8790
CMD ["/opt/env/bin/python","-m","uvicorn","api.main:app","--host","0.0.0.0","--port","8790"]
