// Genuine reference algorithms, with an explicit dataset-specific hard geometry hook.
// PUTN portions linked from the reference repository are GPL-3.0-only.
#include "geometry.hpp"
#include "terrain25d/RpBit.hpp"
#include "terrain25d/RpBitA5.hpp"
#include "terrain25d/SemRrtStar.hpp"
#include "terrain25d/PutnStatic.hpp"
#include <boost/json/src.hpp>
#include <ompl/base/ScopedState.h>
#include <ompl/base/objectives/PathLengthOptimizationObjective.h>
#include <chrono>
#include <iostream>
#include <sstream>

namespace j=boost::json;
namespace t=terrain25d;
using Clock=std::chrono::steady_clock;
static double elapsed(Clock::time_point p){return std::chrono::duration<double>(Clock::now()-p).count();}
static std::string str(const j::value &v){return std::string(v.as_string());}
static t::Point pt(const j::value &v){auto a=v.as_array();return {j::value_to<double>(a[0]),j::value_to<double>(a[1])};}
static std::vector<t::Point3> loadCloud(const std::string &path) {
    std::ifstream input(path, std::ios::binary | std::ios::ate);
    const auto bytes = input.tellg();
    constexpr std::streamsize pointSize = 3 * sizeof(double);
    if (bytes <= 0 || bytes % pointSize != 0)
        throw std::runtime_error("invalid PUTN observation cloud size");
    input.seekg(0);
    std::vector<t::Point3> points;
    points.reserve(bytes / pointSize);
    double xyz[3];
    while (input.read(reinterpret_cast<char *>(xyz), pointSize))
        points.push_back({xyz[0], xyz[1], xyz[2]});
    if (points.size() != static_cast<std::size_t>(bytes / pointSize))
        throw std::runtime_error("could not read the PUTN observation cloud");
    return points;
}
int main(int argc,char **argv){
 try{
  if(argc!=3)throw std::runtime_error("usage: planner_worker prepared-request.json raw-result.json");
  std::ifstream input(argv[1]);std::stringstream buffer;buffer<<input.rdbuf();
  auto req=j::parse(buffer.str()).as_object();
  auto phase=[&](const char *name){if(req.contains("phase_path")){
    auto path=str(req.at("phase_path"));{std::ofstream file(path+".tmp");file<<j::serialize(j::object{{"phase",name}});}
    std::rename((path+".tmp").c_str(),path.c_str());
  }};
  const auto preprocessBegan=Clock::now();
  phase("PREPROCESSING");
  b25::Geometry geometry(str(req.at("geometry_path")));
  std::vector<int> empty((geometry.n-1)*(geometry.n-1),0);
  // Surface height is support elevation; native models receive raw observations separately.
  const double radius=j::value_to<double>(req.at("footprint_radius_m"));
  t::Terrain map(geometry.n,geometry.n,0,0,geometry.spacing,geometry.spacing,geometry.z,empty,{},radius,0,35.);
  map.enableCollisionIndex();
  map.dataset_gate=[&](t::Point a,t::Point b){return geometry.evaluate({a.x,a.y},{b.x,b.y}).valid;};
  const t::Point start=pt(req.at("start")),goal=pt(req.at("goal"));
  auto method=str(req.at("method_id"));
  double budget=j::value_to<double>(req.at("search_budget_s"));
  uint64_t seed=j::value_to<uint64_t>(req.at("planner_seed"));
  j::array snapshots;
  uint64_t late_candidates=0;
  auto publish=[&](double stamp,const std::vector<t::Point> &path,double cost){
   if(!std::isfinite(stamp)||stamp<0)throw std::runtime_error("invalid candidate timestamp");
   if(stamp>budget){++late_candidates;return;}
   j::array xy;for(auto p:path)xy.emplace_back(j::array{p.x,p.y});
   snapshots.emplace_back(j::object{{"available_at_search_s",stamp},{"path_xy",xy},{"native_cost",cost}});
  };
  std::string status="TIMEOUT_NO_SOLUTION";
  double cpp_preprocessing=0;std::uint64_t heuristic_violations=0; j::object diagnostics;diagnostics["geometry_policy"]="native35_capsule_AND_dataset_v8";
  diagnostics["footprint_radius_m"]=radius;diagnostics["common_start_valid"]=map.validState(start);diagnostics["common_goal_valid"]=map.validState(goal);
  auto began=preprocessBegan;
  if(method=="rp_bit"){
   auto field=std::make_shared<t::SafetyField>(t::rpA5LoadField(str(req.at("sem_field_path"))));
   cpp_preprocessing=elapsed(began);phase("SEARCH");began=Clock::now();
   const bool a5=str(req.at("rp_version"))=="A5";if(!a5)throw std::runtime_error("pair benchmark requires A5");
   double setup=elapsed(began);t::RpRunResult result;
   if(a5){
    t::RpA5Options options;options.budget_s=std::max(1e-9,budget-setup);options.planner_seed=seed;
    options.planner.lambda=33.;options.window_samples=4000;options.batch_min=500;
    options.batch_growth=true;options.fast_validity=true;options.lazy_refine=true;options.seed=true;
    options.stop_relative_eps=.001;options.planner.batch_after_first_solution=500;
    auto run=t::runRpBitA5(map,field,start,goal,options);result=std::move(run.run);
    diagnostics["seed_status"]=run.seed_status;diagnostics["seed_s"]=run.seed_s;
    diagnostics["slope_certified"]=run.a5.slope_certified;diagnostics["slope_exact"]=run.a5.slope_exact;
    diagnostics["refine_deferred"]=run.a5.refine_deferred;diagnostics["seed_expansions"]=run.a5.seed_expansions;
    diagnostics["bounded_samples"]=run.a5.bounded_samples;diagnostics["late_publications"]=run.late_publications;
    diagnostics["convergence_stop_enabled"]=true;
    diagnostics["window_samples"]=options.window_samples;diagnostics["relative_eps"]=options.stop_relative_eps;
    j::array logs;for(const auto &b:run.batches)logs.emplace_back(j::object{{"batch",b.batch},{"random_samples",b.random_samples},{"iterations",b.iterations},{"elapsed_s",b.elapsed_s},{"stale_samples",b.stale_samples},{"published_J",std::isfinite(b.published)?j::value(b.published):j::value(nullptr)}});
    diagnostics["batch_log"]=logs;
   }else{
    t::RpRunOptions options;options.budget_s=std::max(1e-9,budget-setup);options.planner_seed=seed;
    options.stop_batches=0;options.planner.lambda=33.;result=t::runRpBit(map,field,start,goal,options);
   }
   diagnostics["rp_version"]=a5?"A5":"A4";diagnostics["termination"]=result.termination;
   j::array origins;for(const auto &p:result.publications){publish(setup+p.elapsed_s,p.path,p.cost.objective);origins.emplace_back(p.origin);}
   diagnostics["publication_origins"]=origins;
   heuristic_violations=result.rp.heuristic_violations;
   if(result.termination=="INVALID_QUERY")status="NATIVE_MODEL_REJECTED";
  }else if(method=="sem_rrtstar"){
   auto field=t::rpA5LoadField(str(req.at("sem_field_path")));
   t::SemRaster raster;auto bounds=field.bounds();
   raster.xmin=bounds.xmin;raster.ymin=bounds.ymin;raster.xmax=bounds.xmax;raster.ymax=bounds.ymax;
   raster.nx=field.nx();raster.ny=field.ny();raster.resolution=field.resolution();
   for(int y=0;y<raster.ny;++y)for(int x=0;x<raster.nx;++x){
    raster.valid.push_back(field.supported(x,y));raster.risk.push_back(field.supported(x,y)?field.risk(x,y):NAN);
   }
   cpp_preprocessing=elapsed(began);phase("SEARCH");began=Clock::now();
   t::SemRrtStar planner(map,std::move(raster));
   planner.setConvergenceStop(.001,4000);
   auto result=planner.solve(start,goal,seed,budget,0,elapsed(began),[&](const t::SemIncumbent &p){publish(p.elapsed_seconds,p.path,p.cost);return true;});
   const auto &cv=planner.convergence();
   diagnostics["convergence_stop_enabled"]=true;diagnostics["relative_eps"]=.001;diagnostics["window_iterations"]=4000;
   diagnostics["converged"]=cv.converged;diagnostics["has_reference"]=cv.has_reference;
   diagnostics["reference_iteration"]=cv.reference_iteration;diagnostics["reference_cost"]=cv.reference_cost;
   diagnostics["iterations"]=planner.counters().iterations;
   diagnostics["termination"]=cv.converged?"CONVERGED_NO_IMPROVEMENT":
      result==t::SemStatus::InvalidHardEndpoints||result==t::SemStatus::InvalidNativeEndpoints?"INVALID_QUERY":"TIME_BUDGET";
   if(result==t::SemStatus::InvalidHardEndpoints||result==t::SemStatus::InvalidNativeEndpoints)status="NATIVE_MODEL_REJECTED";
  }else if(method=="putn_pf_rrtstar"){
   // The paper-first port keeps its native objective and uses the dataset slope cap in tau.
   t::PutnStatic planner(map,loadCloud(str(req.at("cloud_path"))),true,geometry.cap);
   planner.setConvergenceStop(.001,4000);
   cpp_preprocessing=elapsed(began);phase("SEARCH");began=Clock::now();
   const auto outcome=planner.solve(start,goal,seed,budget,true,0,[&](const t::PutnSnapshot &candidate){
    publish(candidate.elapsed_seconds,candidate.path,candidate.planner_objective);
   });
   diagnostics["iterations"]=planner.stats().iterations;
   diagnostics["tau_slope_cap_deg"]=geometry.cap;
   diagnostics["termination"]=outcome==-2?"INVALID_QUERY":
      planner.convergence().converged?"CONVERGED_NO_IMPROVEMENT":"TIME_BUDGET";
   if(outcome==-2)status="NATIVE_MODEL_REJECTED";
  }else throw std::runtime_error("unknown method");
  double wall=elapsed(began);
  if(!snapshots.empty())status="SUCCESS";
  j::object out{{"status",status},{"search_wall_s",wall},{"snapshots",snapshots},
    {"cpp_preprocessing_s",cpp_preprocessing},{"heuristic_violations",heuristic_violations},
    {"late_candidates_rejected",late_candidates},{"diagnostics",diagnostics}};
  phase("SERIALIZATION");
  std::ofstream output(argv[2]);output<<j::serialize(out)<<'\n';return 0;
 }catch(const std::exception &e){std::cerr<<e.what()<<'\n';return 2;}
}
