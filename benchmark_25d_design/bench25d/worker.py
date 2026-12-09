"""One real native worker attempt with measured model preprocessing and offline oracle."""
import importlib.util
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import time
from .data import digest,load_map,sha
from .oracle import evaluate_path
from .storage import atomic_json

ROOT=Path(__file__).resolve().parents[1]
REF=ROOT.parent/'RP-BIT*'/'RP-BIT'


def phase(folder,name):atomic_json(folder/'phase.json',dict(phase=name))


def audit_candidates(request,snapshots,data):
    previous=-1.;previous_cost=math.inf
    for candidate in snapshots:
        stamp=candidate['available_at_search_s'];cost=candidate['native_cost'];path=candidate['path_xy']
        if not math.isfinite(stamp) or not previous<=stamp<=request['search_budget_s']:
            raise ValueError('candidate audit: late/nonmonotonic timestamp')
        if not math.isfinite(cost) or cost>previous_cost+1e-8*max(1.,abs(previous_cost)):
            raise ValueError('candidate audit: objective increased')
        if not path or path[0]!=request['start'] or path[-1]!=request['goal']:
            raise ValueError('candidate audit: exact endpoints required')
        verdict=evaluate_path(request['map_path'],path,data=data)
        if not verdict['valid']:raise ValueError('candidate audit: invalid intermediate path '+verdict['reason'])
        previous=stamp;previous_cost=cost
    return dict(checked=len(snapshots),status='PASS')


def cloud(d,spacing):
    import numpy as np
    s=d['navigation']['cell_size'];n=d['size'];bound=(n-1)*s
    coords=np.linspace(0,bound,int(round(bound/spacing))+1)
    xx,yy=np.meshgrid(coords,coords)
    i=np.minimum(n-2,np.floor(xx/s).astype(int));j=np.minimum(n-2,np.floor(yy/s).astype(int))
    u=xx/s-i;v=yy/s-j;z=np.asarray(d['elevation'],dtype=np.float64)
    zz=np.where(u>=v,z[j,i]+u*(z[j,i+1]-z[j,i])+v*(z[j+1,i+1]-z[j,i+1]),
                z[j,i]+v*(z[j+1,i]-z[j,i])+u*(z[j+1,i+1]-z[j+1,i]))
    return np.column_stack((xx.ravel(),yy.ravel(),zz.ravel()))


def prepare_native(request,folder):
    d,_=load_map(request['map_path']);method=request['method_id']
    prepared=dict(request);metadata={}
    sys.path.insert(0,str(REF/'tools'))
    if method in ('rp_bit','sem_rrtstar'):
        from safe_length_field import build_field
        points=cloud(d,.05);bound=(d['size']-1)*d['navigation']['cell_size']
        field=build_field(points,(0.,0.,bound,bound))
        path=folder/'sem_field.txt';metadata=field.write(path)
        prepared['sem_field_path']=str(path)
    elif method=='putn_pf_rrtstar':
        import numpy as np
        points=cloud(d,.05);path=folder/'cloud.txt'
        with path.open('x') as stream:
            stream.write(str(len(points))+'\n');np.savetxt(stream,points,fmt='%.17g')
        prepared['cloud_text_path']=str(path)
        metadata=dict(cloud_points=len(points),cloud_sha256=sha(path),tau_slope_cap_deg=10.,
                      raw_terrain_density_m=.05,noise_added=False)
    elif method=='sgp_rrtstar':
        # Explicit fork of source-static GP, not the paper-first RBF reconstruction.
        source=REF/'tools/sgp_static_adapter.py'
        text=source.read_text()
        old='self.resolution = .2'
        if text.count(old)!=1:raise RuntimeError('GP reference changed; review resolution patch')
        s=d['navigation']['cell_size']
        text=text.replace(old,f'self.resolution = {s!r}')
        text=text.replace('feature_fields(self.mean, self.gradient, self.variance, bounds)',
                          'feature_fields(self.mean, self.gradient, self.variance, bounds, self.resolution)')
        text=text.replace('"resolution_m": .2','"resolution_m": self.resolution')
        module_path=folder/'gp_reference.py';module_path.write_text(text)
        spec=importlib.util.spec_from_file_location('b25_gp_reference',module_path)
        module=importlib.util.module_from_spec(spec);sys.modules[spec.name]=module;spec.loader.exec_module(module)
        bound=(d['size']-1)*s
        model=module.SGPStaticModel(cloud(d,s),(0.,0.,bound,bound),request['planner_seed'])
        path=folder/'gp_field.txt';ny,nx=model.traversability.shape
        import numpy as np
        with path.open('x') as stream:
            stream.write(f'B25GP1 {nx} {ny} {s:.17g} 0.3\n');np.savetxt(stream,model.traversability,fmt='%.17g')
        prepared['sgp_field_path']=str(path)
        metadata=dict(model.metadata,source_sha256=sha(source),adapted_source_sha256=sha(module_path),
                      adaptation='native prediction grid uses dataset cell_size; physical feature windows preserved',
                      field_sha256=sha(path))
    return prepared,metadata


def run(request_path,result_path):
    request=json.loads(Path(request_path).read_text());folder=Path(result_path).parent
    if sha(request['map_path'])!=request['map_sha256'] or sha(request['geometry_path'])!=request['geometry_sha256']:
        raise ValueError('input integrity failure')
    phase(folder,'PREPROCESSING');started=time.perf_counter()
    prepared,metadata=prepare_native(request,folder)
    preprocessing=time.perf_counter()-started
    prepared['phase_path']=str(folder/'phase.json')
    atomic_json(folder/'prepared.json',prepared)
    binary=ROOT/'build/planner_worker'
    lease=int(os.environ['B25_LEASE_FD']) if 'B25_LEASE_FD' in os.environ else None
    subprocess.run([str(binary),str(folder/'prepared.json'),str(folder/'native_result.json')],check=True,
                   pass_fds=() if lease is None else (lease,))
    phase(folder,'VALIDATION');raw=json.loads((folder/'native_result.json').read_text())
    result=dict(trial_id=request['trial_id'],request_sha256=digest(request),status=raw['status'],
                preprocessing_s=preprocessing+raw.get('cpp_preprocessing_s',0),search_wall_s=raw['search_wall_s'],native_model=metadata,
                snapshots=raw['snapshots'],native_worker_sha256=sha(binary),
                validation_status='NOT_APPLICABLE',timing_policy='native_map_preprocessing_separate_query_setup_search_refine_in_budget',
                heuristic_violations=raw.get('heuristic_violations'))
    result['late_candidates_rejected']=raw.get('late_candidates_rejected',0)
    result['end_to_end_query_s']=result['preprocessing_s']+result['search_wall_s']
    if result['heuristic_violations']:
        raise RuntimeError('RP heuristic violation; refusing publication')
    if request.get('audit_all_candidates'):
        data,_=load_map(request['map_path'])
        result['candidate_audit']=audit_candidates(request,raw['snapshots'],data)
    if raw['snapshots']:
        candidate=raw['snapshots'][-1]
        result.update(candidate)
        began=time.perf_counter();d,_=load_map(request['map_path'])
        verdict=evaluate_path(request['map_path'],candidate['path_xy'],data=d)
        from native_paper_v3_sem_evaluator import SharedSEMField
        d,_=load_map(request['map_path']);bound=(d['size']-1)*d['navigation']['cell_size']
        score=SharedSEMField(cloud(d,.05),(0.,0.,bound,bound)).score_path(candidate['path_xy'])
        verdict.update(pri_sem=score['pri'],pri_sem_status='INDEPENDENT_SORT_REDUCE',sem_auxiliary=score)
        result['validation_s']=time.perf_counter()-began;result['validation']=verdict
        result['validation_status']='VALID' if verdict['valid'] else 'INVALID'
        if not verdict['valid']:result['status']='INVALID_PATH'
    from .campaign import validate_result
    validate_result(result,request)
    phase(folder,'SERIALIZATION');atomic_json(result_path,result)


if __name__=='__main__':
    try:
        run(sys.argv[1],sys.argv[2])
    except ImportError as error:
        request=json.loads(Path(sys.argv[1]).read_text())
        atomic_json(sys.argv[2],dict(trial_id=request['trial_id'],request_sha256=digest(request),
            status='DEPENDENCY_ERROR',preprocessing_s=None,search_wall_s=None,timing_available=False,error=str(error)))
