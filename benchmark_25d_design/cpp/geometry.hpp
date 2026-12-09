#pragma once
#include <algorithm>
#include <cmath>
#include <fstream>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>

namespace b25 {
struct Point { double x,y; };
struct Edge { bool valid=false; double length=0,exposure=0,roughness=0,max_step=0,max_grade=0; };
class Geometry {
public:
 int n; double spacing,cap; std::vector<double> blocked,z,risk,rough,step;
 explicit Geometry(const std::string &filename) {
  std::ifstream in(filename); std::string magic;
  if(!(in>>magic>>n>>spacing>>cap)||magic!="B25D1"||n<2||n>10000||!std::isfinite(spacing)||spacing<=0||!std::isfinite(cap)||cap<=0||cap>=90)
   throw std::runtime_error("invalid geometry header");
  for(auto *layer:{&blocked,&z,&risk,&rough,&step}) {
   layer->resize(size_t(n)*n);
   for(double &v:*layer) if(!(in>>v)||!std::isfinite(v)) throw std::runtime_error("invalid geometry layer");
  }
  for(double v:blocked)if(v!=0 && v!=1)throw std::runtime_error("invalid mask");
  std::string extra;if(in>>extra)throw std::runtime_error("trailing geometry input");
 }
 double bound()const{return (n-1)*spacing;}
 bool inside(Point p)const{return std::isfinite(p.x)&&std::isfinite(p.y)&&p.x>=0&&p.y>=0&&p.x<=bound()&&p.y<=bound();}
 static bool intersects(Point a,Point b,double xmin,double ymin,double xmax,double ymax) {
  double lo=0,hi=1;
  auto slab=[&](double p,double d,double l,double h){
   if(d==0)return p>=l&&p<=h;
   double t=(l-p)/d,u=(h-p)/d;if(t>u)std::swap(t,u);
   lo=std::max(lo,t);hi=std::min(hi,u);return lo<=hi;
  };
  return slab(a.x,b.x-a.x,xmin,xmax)&&slab(a.y,b.y-a.y,ymin,ymax);
 }
 bool clear(Point a,Point b)const {
  if(!inside(a)||!inside(b))return false;
  int ix0=std::max(0,int(std::floor(std::min(a.x,b.x)/spacing-.5)));
  int iy0=std::max(0,int(std::floor(std::min(a.y,b.y)/spacing-.5)));
  int ix1=std::min(n-1,int(std::ceil(std::max(a.x,b.x)/spacing+.5)));
  int iy1=std::min(n-1,int(std::ceil(std::max(a.y,b.y)/spacing+.5)));
  for(int j=iy0;j<=iy1;++j)for(int i=ix0;i<=ix1;++i)
   if(blocked[j*n+i] && intersects(a,b,(i-.5)*spacing,(j-.5)*spacing,(i+.5)*spacing,(j+.5)*spacing))return false;
  return true;
 }
 double height(Point p)const {
  if(!inside(p))throw std::runtime_error("height outside support surface");
  double x=p.x/spacing,y=p.y/spacing;
  int i=std::min(n-2,int(std::floor(x))),j=std::min(n-2,int(std::floor(y)));
  double u=x-i,v=y-j,a=z[j*n+i],b=z[j*n+i+1],c=z[(j+1)*n+i],d=z[(j+1)*n+i+1];
  return u>=v?a+u*(b-a)+v*(d-b):a+v*(c-a)+u*(d-c);
 }
 double field(const std::vector<double> &layer,Point p)const {
  // Closed incident cells: conservative maximum on exact boundaries.
  double result=0;
  int i0=std::max(0,int(std::ceil(p.x/spacing-.5))),i1=std::min(n-1,int(std::floor(p.x/spacing+.5)));
  int j0=std::max(0,int(std::ceil(p.y/spacing-.5))),j1=std::min(n-1,int(std::floor(p.y/spacing+.5)));
  for(int j=j0;j<=j1;++j)for(int i=i0;i<=i1;++i)result=std::max(result,layer[j*n+i]);
  return result;
 }
 Edge evaluate(Point a,Point b)const {
  Edge out;if(!clear(a,b))return out;
  double dx=b.x-a.x,dy=b.y-a.y;
  std::vector<double> ts{0,1};
  auto add=[&](double value){if(value>0&&value<1)ts.push_back(value);};
  for(int k=0;k<n;++k) {
   if(dx!=0){add((k*spacing-a.x)/dx);add(((k+.5)*spacing-a.x)/dx);}
   if(dy!=0){add((k*spacing-a.y)/dy);add(((k+.5)*spacing-a.y)/dy);}
  }
  // Every SW-NE cell diagonal is a subset of x-y=k*spacing.
  if(dx!=dy)for(int k=-(n-1);k<n;++k)add((k*spacing-a.x+a.y)/(dx-dy));
  std::sort(ts.begin(),ts.end());ts.erase(std::unique(ts.begin(),ts.end()),ts.end());
  auto at=[&](double t){return Point{a.x+t*dx,a.y+t*dy};};
  for(size_t k=1;k<ts.size();++k){
   Point mid=at((ts[k-1]+ts[k])/2);
   int i=std::min(n-2,int(std::floor(mid.x/spacing))),j=std::min(n-2,int(std::floor(mid.y/spacing)));
   double u=mid.x/spacing-i,v=mid.y/spacing-j,a0=z[j*n+i],b0=z[j*n+i+1],c0=z[(j+1)*n+i],d0=z[(j+1)*n+i+1];
   double gx=(u>=v?b0-a0:d0-c0)/spacing,gy=(u>=v?d0-b0:c0-a0)/spacing;
   double dt=ts[k]-ts[k-1];
   double planar=std::hypot(dx,dy)*dt,dz=(gx*dx+gy*dy)*dt;
   double grade=planar>0?std::atan2(std::abs(dz),planar)*180/std::acos(-1.):0;
   double length=std::hypot(planar,dz);
   out.length+=length;out.exposure+=length*field(risk,mid);out.roughness+=length*field(rough,mid);
   out.max_step=std::max(out.max_step,field(step,mid));out.max_grade=std::max(out.max_grade,grade);
  }
  out.valid=out.max_grade<=cap+1e-10;return out;
 }
};
}
