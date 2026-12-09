cmake_minimum_required(VERSION 3.20)
project(rpbit_studio_worker LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
find_package(ompl 1.7.0 EXACT REQUIRED CONFIG)
set(REF "${CMAKE_CURRENT_SOURCE_DIR}/reference")
add_executable(planner_worker
  planner_worker.cpp
  "${REF}/src/Terrain.cpp"
  "${REF}/src/FlatDirectCertificate.cpp"
  "${REF}/src/OmplIntegration.cpp"
  "${REF}/src/Safety.cpp"
  "${REF}/src/SemExposure.cpp"
  "${REF}/src/RpBit.cpp"
  "${REF}/src/RpBitA5.cpp"
  "${REF}/src/SemRrtStar.cpp"
  "${REF}/src/HauserLazyPRMstar.cpp"
  "${REF}/src/SemRRTstarCommon.cpp"
)
target_include_directories(planner_worker PRIVATE cpp "${REF}/include" ${OMPL_INCLUDE_DIRS})
target_compile_options(planner_worker PRIVATE -O2 -ffp-contract=off -fno-fast-math)
target_link_libraries(planner_worker PRIVATE ${OMPL_LIBRARIES})
