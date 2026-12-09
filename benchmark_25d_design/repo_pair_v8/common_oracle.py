"""Independent dataset + native whole-cell slope/capsule oracle (no planner code)."""
import math
import numpy as np
from bench25d.oracle import evaluate_path,segment_crosses

class CommonOracle:
 def __init__(self,data):
  self.data=data;self.s=data['navigation']['cell_size'];self.radius=data['navigation']['footprint_radius'];self.bound=(data['size']-1)*self.s
  z=np.asarray(data['terrain_analysis']['support_elevation'],dtype=float);s=self.s
  # Normals via cross products, independent of Terrain's affine-gradient formula.
  h00=z[:-1,:-1];h10=z[:-1,1:];h01=z[1:,:-1];h11=z[1:,1:]
  a=np.stack((np.full_like(h00,s),np.zeros_like(h00),h10-h00),axis=-1)
  b=np.stack((np.full_like(h00,s),np.full_like(h00,s),h11-h00),axis=-1)
  c=np.stack((np.zeros_like(h00),np.full_like(h00,s),h01-h00),axis=-1)
  n1=np.cross(a,b);n2=np.cross(b,c)
  angle1=np.arctan2(np.linalg.norm(n1[:,:,:2],axis=2),abs(n1[:,:,2]));angle2=np.arctan2(np.linalg.norm(n2[:,:,:2],axis=2),abs(n2[:,:,2]))
  bad=np.maximum(angle1,angle2)>math.radians(35)
  y,x=np.nonzero(bad);self.rects=np.column_stack((x*s,y*s,(x+1)*s,(y+1)*s))
  self.r=self.radius+32*np.finfo(float).eps*max(1.,self.bound,self.radius)
 @staticmethod
 def point_segment(p,a,b):
  u=(b[0]-a[0],b[1]-a[1]);den=u[0]*u[0]+u[1]*u[1]
  t=max(0.,min(1.,((p[0]-a[0])*u[0]+(p[1]-a[1])*u[1])/den)) if den else 0.
  return math.hypot(p[0]-a[0]-t*u[0],p[1]-a[1]-t*u[1])
 @classmethod
 def distance(cls,a,b,rect):
  x0,y0,x1,y1=rect;corners=[(x0,y0),(x1,y0),(x1,y1),(x0,y1)]
  if any(x0<=p[0]<=x1 and y0<=p[1]<=y1 for p in (a,b)):return 0.
  distances=[]
  for u,v in zip(corners,corners[1:]+corners[:1]):
   if segment_crosses(a,b,u,v):return 0.
   distances.extend((cls.point_segment(a,u,v),cls.point_segment(b,u,v),cls.point_segment(u,a,b),cls.point_segment(v,a,b)))
  return min(distances)
 def native(self,a,b):
  if min(a[0],b[0])-self.r<=0 or max(a[0],b[0])+self.r>=self.bound or min(a[1],b[1])-self.r<=0 or max(a[1],b[1])+self.r>=self.bound:return False
  if len(self.rects):
   r=self.rects;mask=(r[:,0]<=max(a[0],b[0])+self.r)&(r[:,2]>=min(a[0],b[0])-self.r)&(r[:,1]<=max(a[1],b[1])+self.r)&(r[:,3]>=min(a[1],b[1])-self.r)
   for rect in r[mask]:
    if self.distance(a,b,rect)<=self.r:return False
  return True
 def valid_path(self,map_path,path):
  if not path:return False
  if not evaluate_path(map_path,path,data=self.data)['valid']:return False
  return all(self.native(a,b) for a,b in (list(zip(path,path[1:])) or [(path[0],path[0])]))
