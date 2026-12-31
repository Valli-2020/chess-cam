/* Echter Aufbau: leeres Brett + Grundstellung aus derselben Kameraposition, Figuren per Differenz freigestellt */
const V=require((process.env.VD||__dirname+'/../www')+'/find.js'),fs=require('fs'),{execSync}=require('child_process');
const HT={p:.95,r:1.15,n:1.25,b:1.4,q:1.55,k:1.8};
module.exports=(name,H,zoomOut=1)=>{const{rnd,rn}=H;
  const c0=JSON.parse(fs.readFileSync(`real/${name}.json`)).c,X=c0.map(c=>c[0]),Y=c0.map(c=>c[1]),bw=Math.max(...X)-Math.min(...X),bh=Math.max(...Y)-Math.min(...Y);
  const z=Math.min(1/(bw*1.32),1/(bh*1.32))/zoomOut,cx=(Math.max(...X)+Math.min(...X))/2,cy=(Math.max(...Y)+Math.min(...Y))/2,w=480,h=640;
  for(const k of['leer','start'])execSync(`python3 -c "
from PIL import Image
im=Image.open('real/${name}_${k}.png').convert('RGBA');W,H=im.size
open('/tmp/${name}_${k}.rgba','wb').write(im.transform((${w},${h}),Image.EXTENT,((${cx}-.5/${z})*W,(${cy}-.5/${z})*H,(${cx}+.5/${z})*W,(${cy}+.5/${z})*H),Image.BICUBIC).tobytes())"`);
  const o={z,px:(.5-(cx-.5/z))*z*w,py:(.5-(cy-.5/z))*z*h,wide:name==='weit'},v=new V(w,h,o),rd=k=>{const r=fs.readFileSync(`/tmp/${name}_${k}.rgba`),i=new Uint8Array(w*h*3);for(let p=0;p<w*h;p++)for(let c=0;c<3;c++)i[p*3+c]=r[p*4+c];return[r,i]};
  const [sr,start]=rd('start'),[er,empty0]=rd('leer'),px=c0.map(c=>[((c[0]-cx)*z+.5)*w,((c[1]-cy)*z+.5)*h]),ps=v.prep(sr),corners=v.refine(ps,px);v.calibrate(ps,corners);const g=v.g;
  const at=(x,y,o,k,src)=>{x=Math.max(0,Math.min(w-1.01,x));y=Math.max(0,Math.min(h-1.01,y));const X=x|0,Y=y|0,a=x-X,b=y-Y,p=(Y*w+X)*3;for(let c=0;c<3;c++)o[k+c]=(src[p+c]*(1-a)+src[p+3+c]*a)*(1-b)+(src[p+w*3+c]*(1-a)+src[p+w*3+3+c]*a)*b};
  // leeres Bild auf die Grundstellung registrieren
  const ce=v.refine(v.prep(er),corners),A=[],B=[];corners.forEach(([x,y],i)=>{const[a,b]=ce[i];A.push([x,y,1,0,0,0,-a*x,-a*y]);B.push(a);A.push([0,0,0,x,y,1,-b*x,-b*y]);B.push(b)});const M=V.solve(A,B),bg=new Uint8Array(w*h*3);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const d=M[6]*x+M[7]*y+1;at((M[0]*x+M[1]*y+M[2])/d,(M[3]*x+M[4]*y+M[5])/d,bg,(y*w+x)*3,empty0)}
  // Helligkeitsunterschied der beiden Fotos ausgleichen
  const md=a=>a.sort((x,y)=>x-y)[a.length>>1];for(let c=0;c<3;c++){const r=[];for(const p of g.roi)if(g.ground[p]&&!v.render(g,new Array(64).fill(null))[p])r.push((start[p*3+c]+1)/(bg[p*3+c]+1));const k=md(r);for(let p=0;p<w*h;p++)bg[p*3+c]=Math.min(255,bg[p*3+c]*k)}
  const b0=V.boardOf(V.START),L=v.render(g,b0),big=new Uint8Array(w*h);
  // Zuordnung: jede veränderte Stelle gehört zur nächstliegenden Figur
  for(const s of g.order){if(!b0[s])continue;const m=g.masks[b0[s].toLowerCase()][s];for(const p of m)for(let j=-5;j<=5;j++)for(let i=-5;i<=5;i++){const q=p+j*w+i;if(!L[q])big[q]=big[q]||s+1}}
  const own=new Uint8Array(w*h);let seg=0;for(let p=0;p<w*h;p++){const s=(L[p]&127)||big[p];if(!s)continue;let d=0,q=p*3;for(let c=0;c<3;c++)d+=Math.abs(start[q+c]-bg[q+c]);if(d>30||L[p]&&d>14){own[p]=s;seg++}}
  // kleine Löcher schließen
  for(let it=0;it<3;it++){const t=own.slice();for(let p=w+1;p<w*h-w-1;p++)if(!t[p]){const n={};for(const d of[-1,1,-w,w,-w-1,-w+1,w-1,w+1])if(t[p+d])n[t[p+d]]=(n[t[p+d]]||0)+1;for(const k in n)if(n[k]>=5)own[p]=+k}}
  const spr={};for(let s=0;s<64;s++)if(b0[s]){const m=g.masks[b0[s].toLowerCase()][s];let vis=0;for(const p of m)if(own[p]===s+1)vis++;(spr[b0[s]]=spr[b0[s]]||[]).push({s,share:vis/m.length})}
  for(const c in spr){const mx=Math.max(...spr[c].map(x=>x.share));spr[c]=spr[c].filter(x=>x.share>mx-.12)}
  const frame=(s,t,ox=0,oy=0)=>{const x=s%8+.5+ox,y=(s>>3)+.5+oy,b=g.P(x,y,0),T=g.P(x,y,HT[t]*g.hs),u=g.P(x+.3,y,0),v2=g.P(x,y+.3,0),R=(Math.hypot(u[0]-b[0],u[1]-b[1])+Math.hypot(v2[0]-b[0],v2[1]-b[1]))/2,d=[T[0]-b[0],T[1]-b[1]],l=Math.hypot(...d);return{b,d,n:l>1?[-d[1]/l*R,d[0]/l*R]:[R,0],R,l}};
  function draw(b,off,pick,flip){const o=Uint8Array.from(bg),tmp=[0,0,0];
    for(const s of g.order){const c=b[s];if(!c)continue;const t=c.toLowerCase(),F=frame(s,t,...off[s]),df=q=>{const S=frame(q.s,t);return Math.hypot(S.d[0]-F.d[0],S.d[1]-F.d[1])},src=[...spr[c]].sort((a,b)=>df(a)-df(b))[Math.min(spr[c].length-1,pick[s]%2)].s,S=frame(src,t);
      if(F.l<F.R*1.3||S.l<F.R*1.3){const k=F.R/S.R;S.n=[S.R,0];S.d=[0,-S.R];F.n=[S.R*k,0];F.d=[0,-S.R*k]}
      const rr=F.R*1.6;for(let y=Math.floor(F.b[1]-rr);y<F.b[1]+rr;y++)for(let x=Math.floor(F.b[0]-rr);x<F.b[0]+rr;x++){const e=Math.hypot(x-F.b[0],y-F.b[1])/rr;if(e<1&&x>=0&&y>=0&&x<w&&y<h){const q=(y*w+x)*3,k=1-.28*(1-e);for(let c=0;c<3;c++)o[q+c]*=k}}
      const D=F.n[0]*F.d[1]-F.n[1]*F.d[0],pt=[[-2,-2],[2,-2],[-2,1.6],[2,1.6]].map(([a,e])=>[F.b[0]+a*F.n[0]+e*F.d[0],F.b[1]+a*F.n[1]+e*F.d[1]]),x0=Math.min(...pt.map(p=>p[0])),x1=Math.max(...pt.map(p=>p[0])),y0=Math.min(...pt.map(p=>p[1])),y1=Math.max(...pt.map(p=>p[1])),sg=flip[s]?-1:1;
      for(let y=Math.max(0,y0|0);y<Math.min(h,y1);y++)for(let x=Math.max(0,x0|0);x<Math.min(w,x1);x++){const ex=x-F.b[0],ey=y-F.b[1],a=sg*(ex*F.d[1]-ey*F.d[0])/D,e=(F.n[0]*ey-F.n[1]*ex)/D;if(Math.abs(a)>2)continue;const sx=S.b[0]+a*S.n[0]+e*S.d[0],sy=S.b[1]+a*S.n[1]+e*S.d[1],p=Math.round(sy)*w+Math.round(sx);if(own[p]===src+1){at(sx,sy,tmp,0,start);const q=(y*w+x)*3;o[q]=tmp[0];o[q+1]=tmp[1];o[q+2]=tmp[2]}}}
    return o}
  return{w,h,v,g,draw,at,corners,real:ps,empty:v.prep((()=>{const r=new Uint8Array(w*h*4);for(let p=0;p<w*h;p++)for(let c=0;c<3;c++)r[p*4+c]=bg[p*3+c];return r})()),own};
};
