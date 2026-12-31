/* Brettsuche: Kreuzungspunkte der Felder finden, daraus das Gitter aufbauen und
   anhand der Figuren entscheiden, wo das Brett anfängt und aufhört. */
(function(root){
const V=root.Vision||require('./vision.js');
const apply=(H,x,y)=>{const d=H[6]*x+H[7]*y+1;return[(H[0]*x+H[1]*y+H[2])/d,(H[3]*x+H[4]*y+H[5])/d]};
function fitH(src,dst,S){            // kleinste Quadrate, Bildkoordinaten auf ~1 skaliert
  const A=Array.from({length:8},()=>new Array(8).fill(0)),b=new Array(8).fill(0);
  const add=(r,t)=>{for(let i=0;i<8;i++){b[i]+=r[i]*t;for(let j=0;j<8;j++)A[i][j]+=r[i]*r[j]}};
  src.forEach(([x,y],i)=>{const u=dst[i][0]/S,v=dst[i][1]/S;add([x,y,1,0,0,0,-u*x,-u*y],u);add([0,0,0,x,y,1,-v*x,-v*y],v)});
  const h=V.solve(A,b);return h&&h.map((v,i)=>i<6?v*S:v);
}
function saddles(img,w,h){
  const g=new Float32Array(w*h),t=new Float32Array(w*h);for(let i=0;i<w*h;i++)t[i]=img[i*3]*.35+img[i*3+1]*.5+img[i*3+2]*.15;
  const K=[1,4,6,4,1];for(let y=0;y<h;y++)for(let x=2;x<w-2;x++){let s=0;for(let k=-2;k<=2;k++)s+=K[k+2]*t[y*w+x+k];g[y*w+x]=s/16}
  for(let y=2;y<h-2;y++)for(let x=0;x<w;x++){let s=0;for(let k=-2;k<=2;k++)s+=K[k+2]*g[(y+k)*w+x];t[y*w+x]=s/16}
  const I=t,D=3,R=new Float32Array(w*h),B=13;
  for(let y=B;y<h-B;y++)for(let x=B;x<w-B;x++){const p=y*w+x,c=2*I[p],xx=I[p+D]+I[p-D]-c,yy=I[p+D*w]+I[p-D*w]-c,xy=(I[p+D*w+D]+I[p-D*w-D]-I[p+D*w-D]-I[p-D*w+D])/4,s=xy*xy-xx*yy;R[p]=s>0?s:0}
  const c=[];
  for(let y=B;y<h-B;y++)next:for(let x=B;x<w-B;x++){const p=y*w+x,v=R[p];if(v<25)continue;
    for(let j=-4;j<=4;j++)for(let i=-4;i<=4;i++)if(R[p+j*w+i]>v||R[p+j*w+i]===v&&(j<0||j===0&&i<0))continue next;c.push([v,x,y])}
  c.sort((a,b)=>b[0]-a[0]);
  const at=(x,y)=>{const X=x|0,Y=y|0,a=x-X,b=y-Y,p=Y*w+X;return(I[p]*(1-a)+I[p+1]*a)*(1-b)+(I[p+w]*(1-a)+I[p+w+1]*a)*b};
  const out=[];
  for(const [v,x0,y0] of c.slice(0,1500)){
    const p=y0*w+x0,gx=(I[p+D]-I[p-D])/2/D,gy=(I[p+D*w]-I[p-D*w])/2/D,xx=(I[p+D]+I[p-D]-2*I[p])/D/D,yy=(I[p+D*w]+I[p-D*w]-2*I[p])/D/D,xy=(I[p+D*w+D]+I[p-D*w-D]-I[p+D*w-D]-I[p-D*w+D])/4/D/D,det=xx*yy-xy*xy;
    let x=x0-(yy*gx-xy*gy)/det,y=y0-(xx*gy-xy*gx)/det;if(!(Math.hypot(x-x0,y-y0)<3)){x=x0;y=y0}
    let good=null;
    for(const r of[9,6]){const N=32,s=[];let m=0;for(let k=0;k<N;k++){s[k]=at(x+r*Math.cos(k*2*Math.PI/N),y+r*Math.sin(k*2*Math.PI/N));m+=s[k]/N}
      let ss=0,sy=0;for(let k=0;k<N;k++){s[k]-=m;ss+=s[k]*s[k]}for(let k=0;k<N;k++)sy+=s[k]*s[(k+N/2)%N];
      if(Math.sqrt(ss/N)<7||sy/ss<.45)continue;
      const z=[];for(let k=0;k<N;k++){const a=s[k],b=s[(k+1)%N];if((a<0)!==(b<0))z.push((k+a/(a-b))*2*Math.PI/N)}
      if(z.length!==4)continue;good={x,y,v,th:[(z[0]+z[2]-Math.PI)/2,(z[1]+z[3]-Math.PI)/2]};break}
    if(good)out.push(good)}
  return{pts:out,at};
}
const angDiff=(a,b)=>{let d=Math.abs(a-b)%Math.PI;return Math.min(d,Math.PI-d)};
function grids(img,w,h){
  const {pts,at}=saddles(img,w,h),C=40,cw=Math.ceil(w/C),buck=new Map();
  pts.forEach((p,i)=>{p.i=i;const k=(p.y/C|0)*cw+(p.x/C|0);(buck.get(k)||buck.set(k,[]).get(k)).push(p)});
  const near=(x,y,r,f)=>{let b=null,bd=r;for(let j=(y-r)/C|0;j<=((y+r)/C|0);j++)for(let i=(x-r)/C|0;i<=((x+r)/C|0);i++)for(const p of buck.get(j*cw+i)||[]){
    const d=Math.hypot(p.x-x,p.y-y);if(d<bd&&(!f||f(p))){b=p;bd=d}}return b};
  const pol=(p,a,b)=>{const L=Math.min(Math.hypot(...a),Math.hypot(...b)),k=Math.min(.3,8/L);let s=0;for(const[i,j,q]of[[1,1,1],[-1,-1,1],[1,-1,-1],[-1,1,-1]]){
    const x=p.x+k*(i*a[0]+j*b[0]),y=p.y+k*(i*a[1]+j*b[1]);if(x<0||y<0||x>=w-1||y>=h-1)return 0;s+=q*at(x,y)}return Math.sign(s)};
  const res=[],used=new Map();
  for(const s of pts.slice(0,260)){
    if((used.get(s.i)||0)>1)continue;
    const step=t=>{let b=null,bd=1e9;const r=Math.max(w,h)/7;for(let j=(s.y-r)/C|0;j<=((s.y+r)/C|0);j++)for(let i=(s.x-r)/C|0;i<=((s.x+r)/C|0);i++)for(const p of buck.get(j*cw+i)||[]){
      if(p===s)continue;const dx=p.x-s.x,dy=p.y-s.y,d=Math.hypot(dx,dy);if(d<13||d>r||d>=bd||angDiff(Math.atan2(dy,dx),t)>.16)continue;
      if(Math.min(angDiff(p.th[0],t),angDiff(p.th[1],t))>.3)continue;b=[dx,dy];bd=d}return b};
    const a=step(s.th[0]),b=step(s.th[1]);if(!a||!b)continue;const q=Math.hypot(...a)/Math.hypot(...b);if(q>3||q<.33)continue;
    const ps=pol(s,a,b),G=new Map([['0,0',{p:s,a,b}]]),Q=[[0,0]];if(!ps)continue;
    while(Q.length&&G.size<90){const[i,j]=Q.shift(),c=G.get(i+','+j);
      for(const[di,dj]of[[1,0],[-1,0],[0,1],[0,-1]]){const I=i+di,J=j+dj,key=I+','+J;if(G.has(key)||Math.abs(I)>8||Math.abs(J)>8)continue;
        const v=di?c.a.map(x=>x*di):c.b.map(x=>x*dj),L=Math.hypot(...v),n=near(c.p.x+v[0],c.p.y+v[1],.24*L,p=>pol(p,c.a,c.b)===((I+J)%2?-ps:ps));
        if(!n)continue;const d=[n.x-c.p.x,n.y-c.p.y];G.set(key,{p:n,a:di?d.map(x=>x*di):c.a,b:dj?d.map(x=>x*dj):c.b});Q.push([I,J])}}
    if(G.size<9)continue;
    let M=[...G].map(([k,c])=>[k.split(',').map(Number),[c.p.x,c.p.y],c.p]),H=null;
    for(let it=0;it<3;it++){H=fitH(M.map(m=>m[0]),M.map(m=>m[1]),Math.max(w,h));if(!H)break;const N=[],seen=new Set();
      for(let J=-8;J<=8;J++)for(let I=-8;I<=8;I++){const c=apply(H,I,J),e=apply(H,I+1,J),f=apply(H,I,J+1),d=1+H[6]*I+H[7]*J;if(d<=0)continue;const L=Math.min(Math.hypot(e[0]-c[0],e[1]-c[1]),Math.hypot(f[0]-c[0],f[1]-c[1]));
        if(!(L>8&&L<w)||c[0]<0||c[1]<0||c[0]>=w||c[1]>=h)continue;const n=near(c[0],c[1],Math.max(2,L*(it?.09:.14)));if(n&&!seen.has(n)&&pol(n,[e[0]-c[0],e[1]-c[1]],[f[0]-c[0],f[1]-c[1]])===((I+J)%2?-ps:ps)){seen.add(n);N.push([[I,J],[n.x,n.y],n])}}
      if(N.length<9){H=null;break}M=N}
    if(!H)continue;
    let win=null;for(let oj=-8;oj<=2;oj++)for(let oi=-8;oi<=2;oi++){const k=M.filter(m=>m[0][0]>=oi&&m[0][0]<oi+7&&m[0][1]>=oj&&m[0][1]<oj+7);if(!win||k.length>win.length)win=k}
    H=fitH(win.map(m=>m[0]),win.map(m=>m[1]),Math.max(w,h));if(!H)continue;
    win.forEach(m=>used.set(m[2].i,(used.get(m[2].i)||0)+1));res.push({n:win.length,H,M:win});if(win.length>=42)break;
  }
  return res.sort((a,b)=>b.n-a.n).slice(0,2);
}
/* Liefert {corners,cost,ok,n} oder null */
V.prototype.find=function(img,fen){
  const {w,h}=this;let best=null;
  for(const g of grids(img,w,h)){if(g.n<12)continue;
    const is=g.M.map(m=>m[0][0]),js=g.M.map(m=>m[0][1]),i0=Math.min(...is),i1=Math.max(...is),j0=Math.min(...js),j1=Math.max(...js);
    for(let oj=j1-7;oj<=j0-1;oj++)for(let oi=i1-7;oi<=i0-1;oi++){
      const c=[[0,0],[8,0],[8,8],[0,8]].map(p=>apply(g.H,p[0]+oi,p[1]+oj));if(c.some(p=>!(p[0]>-w*.02&&p[1]>-h*.02&&p[0]<w*1.02&&p[1]<h*1.02)))continue;
      const r=this.calibrate(img,c,fen,true);if(r&&(!best||r.cost<best.cost))best={corners:c,cost:r.cost,ok:r.ok,n:g.n}}
    if(best&&best.ok&&g.n>=20)break}
  return best;
};
/* Von Hand gesetzte Ecken auf die Feldkreuzungen einrasten */
V.prototype.refine=function(img,corners){
  const {w,h}=this,cs=V.sortCorners(corners);let H=fitH([[0,0],[8,0],[8,8],[0,8]],cs,Math.max(w,h));if(!H)return corners;
  const {pts}=saddles(img,w,h);let n=0;
  for(const tol of[.3,.15,.1]){const S=[],D=[];for(let J=1;J<8;J++)for(let I=1;I<8;I++){const c=apply(H,I,J),e=apply(H,I+1,J),f=apply(H,I,J+1),L=Math.min(Math.hypot(e[0]-c[0],e[1]-c[1]),Math.hypot(f[0]-c[0],f[1]-c[1]));
      let b=null,bd=tol*L;for(const p of pts){const d=Math.hypot(p.x-c[0],p.y-c[1]);if(d<bd){bd=d;b=p}}if(b){S.push([I,J]);D.push([b.x,b.y])}}
    if(S.length<14||new Set(S.map(s=>s[1])).size<3||new Set(S.map(s=>s[0])).size<3)return n?best:corners;
    H=fitH(S,D,Math.max(w,h));if(!H)return corners;n=S.length;var best=[[0,0],[8,0],[8,8],[0,8]].map(p=>apply(H,p[0],p[1]))}
  const L=Math.hypot(cs[1][0]-cs[0][0],cs[1][1]-cs[0][1])/8;
  return best.every((p,i)=>Math.hypot(p[0]-cs[i][0],p[1]-cs[i][1])<.6*L)?best:corners;
};
if(typeof module!=='undefined'&&module.exports)module.exports=V;
})(typeof window!=='undefined'?window:globalThis);
