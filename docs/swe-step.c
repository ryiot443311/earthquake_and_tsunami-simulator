#include <wasm_simd128.h>
#define V v128_t
#define L(x) wasm_v128_load(x)
#define A wasm_f32x4_add
#define M wasm_f32x4_mul
#define D wasm_f32x4_sub
#define I static inline __attribute__((always_inline))
I V fr(V q,V f){V x=M(f,wasm_f32x4_abs(q));
  return wasm_f32x4_div(q,A(wasm_f32x4_splat(1),x));}
/* 流れ：a〜b の格子。k が 1 なら縁の吸い込み sp を掛ける */
I void uv(float*e,float*U,float*W,float*c,int N,int w,int a,int b,int k){
  float*au=c,*av=c+N,*fu=av+N,*fv=fu+N,*sp=fv+N+N;
  for(int n=a;n<b;n+=4){
    V E=L(e+n),q=fr(D(L(U+n),M(L(au+n),D(E,L(e+n-1)))),L(fu+n)),p=fr(D(L(W+n),M(L(av+n),D(E,L(e+n-w)))),L(fv+n));
    if(k){V S=L(sp+n);q=M(q,S);p=M(p,S);}
    wasm_v128_store(U+n,q);wasm_v128_store(W+n,p);
  }
}
I void ee(float*e,float*U,float*W,float*c,int N,int w,int a,int b,int k){
  float*ic=c+4*N,*sp=ic+N;
  for(int n=a;n<b;n+=4){
    V q=D(L(e+n),M(L(ic+n),A(D(L(U+n+1),L(U+n)),D(L(W+n+w),L(W+n)))));
    wasm_v128_store(e+n,k?M(L(sp+n),q):q);
  }
}
/* st：e・U・V、c：au・av・fu・fv・ic・sp（どれも N 個ずつ）。範囲 r0〜r1・c0〜c1 を T 刻み。行をずらして重ねる（1行ずつ進めたのと同じ結果で、同じ行を続けて使える） */
__attribute__((export_name("step"))) void step(float*e,float*c,int N,int w,int h,int r0,int r1,int c0,int c1,int T,int m){
  float*U=e+N,*W=U+N;
  /* c0・c1+1・m・w はどれも4の倍数（4つずつの組が、2つの範囲や行の境をまたがない） */
  int x0=c0>m?c0:m,x1=c1+1<w-m?c1+1:w-m;
  for(int R=r0;R<=r1+T;R++)for(int s=0;s<T;s++){
    int r=R-s;if(r<r0||r>r1+1)continue;
    if(r<=r1){int o=r*w;
      if(r<m||r>=h-m||x1<=x0)uv(e,U,W,c,N,w,o+c0,o+c1+1,1);
      else{ if(c0<x0)uv(e,U,W,c,N,w,o+c0,o+x0,1);uv(e,U,W,c,N,w,o+x0,o+x1,0);if(x1<=c1)uv(e,U,W,c,N,w,o+x1,o+c1+1,1);}
    }
    if(r>r0||r==1){int o=(r-1)*w;
      if(r-1<m||r-1>=h-m||x1<=x0)ee(e,U,W,c,N,w,o+c0,o+c1+1,1);
      else{ if(c0<x0)ee(e,U,W,c,N,w,o+c0,o+x0,1);ee(e,U,W,c,N,w,o+x0,o+x1,0);if(x1<=c1)ee(e,U,W,c,N,w,o+x1,o+c1+1,1);}
    }
  }
}
