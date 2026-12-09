"""Independent offline verifier using triangle half-plane clipping.

Does not invoke/reuse the C++ grid traversal or rectangle slab implementation.
"""
import math
from .data import load_map


def cross(a,b,c):return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])


def segment_crosses(a,b,c,d):
    def on(p,q,r):return cross(p,q,r)==0 and min(p[0],q[0])<=r[0]<=max(p[0],q[0]) and min(p[1],q[1])<=r[1]<=max(p[1],q[1])
    return ((cross(a,b,c)>0)!=(cross(a,b,d)>0) and (cross(c,d,a)>0)!=(cross(c,d,b)>0)) or any(
        (on(p,q,r) for p,q,r in ((a,b,c),(a,b,d),(c,d,a),(c,d,b))))


def clip(a,b,polygon):
    lo,hi=0.,1.
    for p,q in zip(polygon,polygon[1:]+polygon[:1]):
        v=cross(p,q,a);delta=cross(p,q,b)-v
        if delta==0:
            if v<0:return None
        elif delta>0:lo=max(lo,-v/delta)
        else:hi=min(hi,-v/delta)
    return (lo,hi) if hi>lo else None


def evaluate_path(map_path,path,*,data=None):
    d=data if data is not None else load_map(map_path)[0]
    n=d['size'];s=d['navigation']['cell_size'];bound=(n-1)*s
    analysis=d['terrain_analysis'];z=analysis['support_elevation']
    totals=dict(length_m=0.,terrain_exposure_m=0.,roughness_exposure_m2=0.,max_step_m=0.,max_grade_deg=0.)
    if not path:return dict(valid=False,reason='EMPTY')
    def inside(p):return len(p)==2 and all(math.isfinite(x) and 0<=x<=bound for x in p)
    def height(p):
        i=min(n-2,int(p[0]/s));j=min(n-2,int(p[1]/s));u=p[0]/s-i;v=p[1]/s-j
        # Barycentric weights, independent of planner's affine difference formula.
        return ((1-u)*z[j][i]+(u-v)*z[j][i+1]+v*z[j+1][i+1] if u>=v else
                (1-v)*z[j][i]+(v-u)*z[j+1][i]+u*z[j+1][i+1])
    def field(key,p):
        values=[analysis[key][y][x] for y in range(max(0,math.ceil(p[1]/s-.5)),min(n-1,math.floor(p[1]/s+.5))+1)
                for x in range(max(0,math.ceil(p[0]/s-.5)),min(n-1,math.floor(p[0]/s+.5))+1)]
        return max(values)
    pairs=list(zip(path,path[1:])) or [(path[0],path[0])]
    for a,b in pairs:
        if not inside(a) or not inside(b):return dict(valid=False,reason='OUTSIDE')
        lowx=max(0,math.floor(min(a[0],b[0])/s-.5));highx=min(n-1,math.ceil(max(a[0],b[0])/s+.5))
        lowy=max(0,math.floor(min(a[1],b[1])/s-.5));highy=min(n-1,math.ceil(max(a[1],b[1])/s+.5))
        for y in range(lowy,highy+1):
            for x in range(lowx,highx+1):
                if not d['grid'][y][x]:continue
                poly=[((x-.5)*s,(y-.5)*s),((x+.5)*s,(y-.5)*s),((x+.5)*s,(y+.5)*s),((x-.5)*s,(y+.5)*s)]
                if (poly[0][0]<=a[0]<=poly[2][0] and poly[0][1]<=a[1]<=poly[2][1]) or any(
                        segment_crosses(a,b,p,q) for p,q in zip(poly,poly[1:]+poly[:1])):
                    return dict(valid=False,reason='BLOCKED')
        cuts={0.,1.}
        for y in range(max(0,lowy-1),min(n-2,highy)+1):
            for x in range(max(0,lowx-1),min(n-2,highx)+1):
                sw=(x*s,y*s);se=((x+1)*s,y*s);ne=((x+1)*s,(y+1)*s);nw=(x*s,(y+1)*s)
                for tri in ([sw,se,ne],[sw,ne,nw]):
                    interval=clip(a,b,tri)
                    if interval:cuts.update(interval)
        for axis in (0,1):
            delta=b[axis]-a[axis]
            if delta:
                for k in range(n):
                    t=((k+.5)*s-a[axis])/delta
                    if 0<t<1:cuts.add(t)
        cuts=sorted(t for t in cuts if 0<=t<=1)
        at=lambda t:[a[axis]+t*(b[axis]-a[axis]) for axis in (0,1)]
        for lo,hi in zip(cuts,cuts[1:]):
            p,q,mid=at(lo),at(hi),at((lo+hi)/2)
            i=min(n-2,int(mid[0]/s));j=min(n-2,int(mid[1]/s))
            u=mid[0]/s-i;v=mid[1]/s-j
            # Recover the affine plane from a 3D triangle normal, avoiding cancellation
            # of nearly identical interpolated heights at nearly coincident cuts.
            tri=([(i*s,j*s,z[j][i]),((i+1)*s,j*s,z[j][i+1]),((i+1)*s,(j+1)*s,z[j+1][i+1])] if u>=v else
                 [(i*s,j*s,z[j][i]),((i+1)*s,(j+1)*s,z[j+1][i+1]),(i*s,(j+1)*s,z[j+1][i])])
            e=[tri[1][k]-tri[0][k] for k in range(3)];f=[tri[2][k]-tri[0][k] for k in range(3)]
            normal=[e[1]*f[2]-e[2]*f[1],e[2]*f[0]-e[0]*f[2],e[0]*f[1]-e[1]*f[0]]
            dz=-(normal[0]*(b[0]-a[0])+normal[1]*(b[1]-a[1]))/normal[2]*(hi-lo)
            planar=math.dist(a,b)*(hi-lo);length=math.hypot(planar,dz)
            grade=math.degrees(math.atan2(abs(dz),planar)) if planar else 0.
            totals['length_m']+=length
            totals['terrain_exposure_m']+=length*field('traversability_cost',mid)
            totals['roughness_exposure_m2']+=length*field('roughness',mid)
            totals['max_step_m']=max(totals['max_step_m'],field('step_height',mid))
            totals['max_grade_deg']=max(totals['max_grade_deg'],grade)
    valid=totals['max_grade_deg']<=d['navigation']['max_slope_degrees']+1e-10
    turns=0
    compact=[path[0]]
    for p in path[1:]:
        if p!=compact[-1]:compact.append(p)
    for a,b,c in zip(compact,compact[1:],compact[2:]):
        u=[b[i]-a[i] for i in (0,1)];v=[c[i]-b[i] for i in (0,1)]
        angle=math.acos(max(-1.,min(1.,sum(u[i]*v[i] for i in (0,1))/(math.hypot(*u)*math.hypot(*v)))))
        turns+=angle>math.pi/6
    # Fixed XY arclength samples for reporting only; validation used original edges.
    sampled=[compact[0]];remaining=.25
    for a,b in zip(compact,compact[1:]):
        length=math.dist(a,b);at=remaining
        while at<length:
            sampled.append([a[k]+at/length*(b[k]-a[k]) for k in (0,1)]);at+=.25
        remaining=at-length
    if sampled[-1]!=compact[-1]:sampled.append(compact[-1])
    resampled_turns=0
    for a,b,c in zip(sampled,sampled[1:],sampled[2:]):
        u=[b[k]-a[k] for k in (0,1)];v=[c[k]-b[k] for k in (0,1)]
        denominator=math.hypot(*u)*math.hypot(*v)
        if denominator:
            angle=math.acos(max(-1.,min(1.,sum(u[k]*v[k] for k in (0,1))/denominator)))
            resampled_turns+=angle>math.pi/6
    return dict(totals,valid=valid,reason='OK' if valid else 'GRADE',
                sti_raw_per_m=turns/totals['length_m'] if totals['length_m'] else None,
                sti_resampled_per_m=resampled_turns/totals['length_m'] if totals['length_m'] else None,
                pri_sem=None,pri_sem_status='NOT_IMPLEMENTED_IN_INDEPENDENT_ORACLE')
