cmake_minimum_required(VERSION 3.20)
project(rpbit_studio_worker LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
find_package(ompl 1.7.0 EXACT REQUIRED CONFIG)
find_package(Eigen3 3.3 REQUIRED NO_MODULE)
set(BENCH "${CMAKE_CURRENT_SOURCE_DIR}/../../benchmark_25d_design")
set(REF "${BENCH}/repo_pair_v8/reference")
add_executable(planner_worker
  "${BENCH}/repo_pair_v8/planner_worker.cpp"
  "${REF}/src/Terrain.cpp"
  "${REF}/src/FlatDirectCertificate.cpp"
  "${REF}/src/OmplIntegration.cpp"
  "${REF}/src/Safety.cpp"
  "${REF}/src/SemExposure.cpp"
  "${REF}/src/RpBit.cpp"
  "${REF}/src/RpBitA5.cpp"
  "${REF}/src/SemRrtStar.cpp"
  "${REF}/src/PutnStatic.cpp"
  "${REF}/src/HauserLazyPRMstar.cpp"
  "${REF}/src/SemRRTstarCommon.cpp"
)
target_include_directories(planner_worker PRIVATE "${BENCH}/cpp" "${REF}/include" ${OMPL_INCLUDE_DIRS})
target_compile_options(planner_worker PRIVATE -O2 -ffp-contract=off -fno-fast-math)
target_link_libraries(planner_worker PRIVATE Eigen3::Eigen ${OMPL_LIBRARIES})
