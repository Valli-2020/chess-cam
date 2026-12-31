/* Zugerkennung per Vorher-Nachher-Vergleich.
   Brettkoordinaten: X = Linie (a=0..8), Y = Reihe (1=0..8), Z = Höhe, Einheit = ein Feld.
   Aus den vier Brettecken wird die Kameralage berechnet. Damit lässt sich für jede Stellung vorhersagen,
   welche Pixel welche Figur zeigt (inklusive Verdeckung). Für jeden legalen Zug wird geprüft,
   wie gut die vorhergesagte Änderung zur tatsächlichen Bildänderung passt. */
(function(root){
const ChessLib=root.Chess||(typeof require!=='undefined'?require('./chess.js').Chess:null);
// Figuren stehen selten genau in der Feldmitte: neun mögliche Ablagen
const OFF=[[0,0],[.15,0],[-.15,0],[0,.15],[0,-.15],[.13,.13],[-.13,.13],[.13,-.13],[-.13,-.13]];
const START='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const HEIGHT={p:.95,r:1.15,n:1.25,b:1.4,q:1.55,k:1.8};
const PROFILE=[[0,.3],[.35,.27],[.6,.2],[.85,.23],[1,.13]];   // [Anteil der Höhe, Radius]
const BEAM=12,NEG=.3,SH=.8,ABS=.2,SPR=.8;

function solve(A,b){            // Gauß mit Pivotsuche
  const n=b.length;A=A.map((r,i)=>[...r,b[i]]);
  for(let c=0;c<n;c++){
    let p=c;for(let r=c+1;r<n;r++)if(Math.abs(A[r][c])>Math.abs(A[p][c]))p=r;
    [A[c],A[p]]=[A[p],A[c]];if(Math.abs(A[c][c])<1e-12)return null;
    for(let r=0;r<n;r++)if(r!==c){const f=A[r][c]/A[c][c];for(let k=c;k<=n;k++)A[r][k]-=f*A[c][k]}
  }
  return A.map((r,i)=>r[n]/r[i]);
}
function homography(src,dst){
  const A=[],b=[];
  src.forEach(([x,y],i)=>{const [u,v]=dst[i];
    A.push([x,y,1,0,0,0,-u*x,-u*y]);b.push(u);A.push([0,0,0,x,y,1,-v*x,-v*y]);b.push(v)});
  const h=solve(A,b);return h&&[...h,1];
}
function hull(pts){
  pts=pts.slice().sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const cr=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]);
  const half=ps=>{const h=[];for(const p of ps){while(h.length>1&&cr(h[h.length-2],h[h.length-1],p)<=0)h.pop();h.push(p)}h.pop();return h};
  return half(pts).concat(half(pts.reverse()));
}
const median=a=>{if(!a.length)return NaN;a.sort((x,y)=>x-y);return a[a.length>>1]};
function sortCorners(p){       // gegen den Uhrzeigersinn, wie im Bild gesehen
  const cx=p.reduce((s,q)=>s+q[0],0)/4,cy=p.reduce((s,q)=>s+q[1],0)/4;
  return p.slice().sort((a,b)=>Math.atan2(b[1]-cy,b[0]-cx)-Math.atan2(a[1]-cy,a[0]-cx));
}
function boardOf(fen){         // 64 Einträge, Index = Reihe*8+Linie
  const b=new Array(64).fill(null);
  fen.split(' ')[0].split('/').forEach((row,i)=>{let f=0;
    for(const c of row){if(c>='1'&&c<='8')f+=+c;else{b[(7-i)*8+f]=c;f++}}});
  return b;
}

const full0=(cand,h)=>{let b=null;for(const c of cand){const s=c.s-(h.score-c.hyp.score);if(!b||s>b.s)b={s}}return b};   // bester legaler Zug über alle noch offenen Stellungen
/* Wie stark rauscht das Bild ohne echte Änderung? Ruhige Aufnahmen erlauben schärfere Unterscheidung (dunkel auf dunkel). */
const WIDE=4,NMAX=120;
function process_noise(old,img,fs,roi){const H=new Uint32Array(256);let n=0;for(let i=0;i<roi.length;i+=5){const p=roi[i],q=p*3+(i%3);H[Math.min(255,Math.abs(img[q]-old[q]*fs[p])|0)]++;n++}
  let c=0,m=0;while(m<255&&(c+=H[m])<n/2)m++;return Math.max(18,Math.min(NMAX,2*(1.48*(m+.5))**2+10))}
class Vision{
  // o: Zoom z und Lage der optischen Achse (px,py) im Bildausschnitt; wide = unbekanntes Weitwinkelobjektiv
  constructor(w,h,o={}){this.w=w;this.h=h;this.z=o.z||1;this.px=o.px??w/2;this.py=o.py??h/2;this.wide=!!o.wide;this.stamp=new Uint32Array(w*h);this.stampId=0;this.maskStamp=new Uint32Array(w*h);this.maskId=0;this.tmpL=new Uint8Array(w*h)}
  // Bild (RGBA) -> geglättetes RGB
  prep(rgba){
    const {w,h}=this,n=w*h,out=new Uint8ClampedArray(n*3),t=new Uint16Array(n*3);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x,a=x?i-1:i,b=x<w-1?i+1:i;
      for(let c=0;c<3;c++)t[i*3+c]=rgba[a*4+c]+2*rgba[i*4+c]+rgba[b*4+c]}
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=y*w+x,a=y?i-w:i,b=y<h-1?i+w:i;
      for(let c=0;c<3;c++)out[i*3+c]=(t[a*3+c]+2*t[i*3+c]+t[b*3+c])/16}
    return out;
  }
  geometry(corners,rot,f,hs){  // corners: gegen den Uhrzeigersinn sortiert; rot: welche Ecke ist a1
    const {w,h}=this,c=[0,1,2,3].map(i=>corners[(i+rot)%4]);
    const F=f*this.z*Math.max(w,h),cx=this.px,cy=this.py;
    const H=homography([[0,0],[8,0],[8,8],[0,8]],c.map(p=>[(p[0]-cx)/F,(p[1]-cy)/F]));
    if(!H)return null;
    let a=[H[0],H[3],H[6]],b=[H[1],H[4],H[7]],t=[H[2],H[5],H[8]];
    const L=v=>Math.hypot(...v),s=2/(L(a)+L(b));
    const skew=Math.abs(L(a)-L(b))*s+Math.abs(a[0]*b[0]+a[1]*b[1]+a[2]*b[2])*s*s;
    a=a.map(v=>v*s);b=b.map(v=>v*s);t=t.map(v=>v*s);
    const r=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
    const P=(X,Y,Z)=>{const d=a[2]*X+b[2]*Y+r[2]*Z+t[2];
      return[cx+F*(a[0]*X+b[0]*Y+r[0]*Z+t[0])/d,cy+F*(a[1]*X+b[1]*Y+r[1]*Z+t[1])/d]};
    const dot=(u,v)=>u[0]*v[0]+u[1]*v[1]+u[2]*v[2];
    const cam=[-dot(a,t),-dot(b,t),-dot(r,t)];
    return{P,cam,hs,rot,skew,elev:Math.atan2(cam[2],Math.hypot(cam[0]-4,cam[1]-4))*180/Math.PI};
  }
  fillPoly(poly,cb){
    const {w,h}=this;let y0=Infinity,y1=-Infinity;for(const p of poly){y0=Math.min(y0,p[1]);y1=Math.max(y1,p[1])}
    for(let y=Math.max(0,Math.ceil(y0));y<=Math.min(h-1,Math.floor(y1));y++){
      let l=Infinity,r=-Infinity;
      for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length];
        if((a[1]<=y)!==(b[1]<=y)){const x=a[0]+(y-a[1])*(b[0]-a[0])/(b[1]-a[1]);l=Math.min(l,x);r=Math.max(r,x)}}
      for(let x=Math.max(0,Math.ceil(l));x<=Math.min(w-1,Math.floor(r));x++)cb(y*w+x);
    }
  }
  build(geo){                  // Masken je Figurentyp und Feld
    const g={...geo,masks:{}},{w,h}=this,gl=new Uint8Array(w*h);   // 0 außen, 1 hell, 2 dunkel
    for(let s=0;s<64;s++){const x=s%8,y=s>>3;
      this.fillPoly([[x,y],[x+1,y],[x+1,y+1],[x,y+1]].map(p=>g.P(p[0],p[1],0)),i=>gl[i]=(x+y)%2?1:2)}
    g.ground=gl;
    const shape=(k,s,o)=>{
      const x=s%8+.5+OFF[o][0],y=(s>>3)+.5+OFF[o][1],H=HEIGHT[k]*g.hs,out=[],id=++this.maskId,
        rings=PROFILE.map(([z,r])=>Array.from({length:12},(_,i)=>g.P(x+r*Math.cos(i*Math.PI/6),y+r*Math.sin(i*Math.PI/6),z*H)));
      for(let i=1;i<rings.length;i++)this.fillPoly(hull(rings[i-1].concat(rings[i])),p=>{if(this.maskStamp[p]!==id){this.maskStamp[p]=id;out.push(p)}});
      return Int32Array.from(out)};
    for(const k in HEIGHT)g.masks[k]=Array.from({length:64},(_,s)=>shape(k,s,0));
    const cache=new Map();g.mask=(k,s,o)=>{if(!o)return g.masks[k][s];const key=k+s+'/'+o;let m=cache.get(key);if(!m)cache.set(key,m=shape(k,s,o));return m};
    // Fußpunkt, Neigung und Breite einer Figur im Bild; damit lässt sich ihr Aussehen auf ein anderes Feld übertragen
    g.frame=(k,s,o)=>{const x=s%8+.5+OFF[o][0],y=(s>>3)+.5+OFF[o][1],b=g.P(x,y,0),T=g.P(x,y,HEIGHT[k]*g.hs),u=g.P(x+.3,y,0),v=g.P(x,y+.3,0),R=(Math.hypot(u[0]-b[0],u[1]-b[1])+Math.hypot(v[0]-b[0],v[1]-b[1]))/2,d=[T[0]-b[0],T[1]-b[1]],l=Math.hypot(d[0],d[1]);
      return{b,d,l,R,n:l>1?[-d[1]/l*R,d[0]/l*R]:[R,0]}};
    g.pa=Math.max(1,g.masks.p.reduce((a,m)=>a+m.length,0)/64);g.ka=Math.max(...g.masks.k.map(m=>m.length));
    g.order=Array.from({length:64},(_,s)=>s).sort((p,q)=>
      Math.hypot(q%8+.5-g.cam[0],(q>>3)+.5-g.cam[1])-Math.hypot(p%8+.5-g.cam[0],(p>>3)+.5-g.cam[1]));
    let roi=new Uint8Array(w*h);for(let i=0;i<w*h;i++)roi[i]=gl[i]?1:0;
    for(const s of g.order)for(const p of g.masks.k[s])roi[p]=1;
    g.roi=[];for(let i=0;i<w*h;i++)if(roi[i])g.roi.push(i);g.roi=Int32Array.from(g.roi);g.at=new Int32Array(w*h).fill(-1);g.roi.forEach((p,i)=>g.at[p]=i);
    return g;
  }
  render(g,b,off,L){              // Bit 7 = Weiß, Bits 0-6 = Feld+1; 0 = Boden
    if(L)L.fill(0);else L=new Uint8Array(this.w*this.h);
    for(const s of g.order){const c=b[s];if(!c)continue;const lo=c.toLowerCase(),v=(s+1)|(c!==lo?128:0),m=g.mask(lo,s,off?off[s]:0);
      for(let i=0;i<m.length;i++)L[m[i]]=v}
    return L;
  }
  classStats(g,L,img){         // Farbmodell: 1 hell, 2 dunkel, 3 weiße Figur, 4 schwarze Figur
    const S=Array.from({length:5},()=>({n:0,m:[0,0,0],v:[0,0,0]}));
    for(const p of g.roi){const l=L[p],k=l?(l&128?3:4):g.ground[p];if(!k)continue;
      const s=S[k];s.n++;for(let c=0;c<3;c++){const v=img[p*3+c];s.m[c]+=v;s.v[c]+=v*v}}
    for(const s of S)for(let c=0;c<3;c++){s.m[c]/=s.n||1;s.v[c]=s.v[c]/(s.n||1)-s.m[c]**2+60}
    return S;
  }
  /* Kalibrierung aus der Grundstellung: Drehung, Brennweite und Figurenhöhe so wählen,
     dass die vorhergesagten Bereiche farblich möglichst einheitlich sind. */
  calibrate(img,corners,fen=START,quick){
    const cs=sortCorners(corners),b=boardOf(fen);let best=null;
    const test=(rot,f,hs)=>{
      const geo=this.geometry(cs,rot,f,hs);if(!geo||geo.cam[2]<=0)return null;
      const g=this.build(geo),L=this.render(g,b),S=this.classStats(g,L,img);
      let cost=0,n=0;for(let k=1;k<5;k++){n+=S[k].n;for(let c=0;c<3;c++)cost+=S[k].n*Math.log(S[k].v[c])/2}
      const lum=k=>S[k].m[0]+S[k].m[1]+S[k].m[2];
      cost=cost/n+geo.skew*4+(lum(3)<lum(4)?5:0)+(lum(1)<lum(2)?5:0);
      const r={cost,g,L,S,rot,f,hs};if(!best||cost<best.cost)best=r;return r;
    };
    for(let rot=0;rot<4;rot++)test(rot,.8,1);
    if(!best)return null;
    if(quick)return{cost:best.cost,rot:best.rot,ok:this.judge(best.S),g:best.g,S:best.S};
    const rot=best.rot;
    for(const f of this.wide?[.35,.45,.55,.65,.72,.8,.9,1.05]:[.65,.72,.8,.9,1.05])for(const hs of[.8,1.05,1.3,1.55])test(rot,f,hs);
    const {f,hs}=best;for(const df of[.95,1,1.05])for(const dh of[-.12,0,.12])test(rot,f*df,hs+dh);
    const S=best.S,lum=k=>(S[k].m[0]+S[k].m[1]+S[k].m[2])/3;
    this.g=best.g;this.S=S;this.cs=cs;
    this.info={elev:best.g.elev,rot,f:best.f,hs:best.hs,cost:best.cost,
      ok:this.judge(S),contrast:lum(2)-lum(4)};
    return this.info;
  }
  judge(S){const l=k=>(S[k].m[0]+S[k].m[1]+S[k].m[2])/3;return l(3)-l(4)>25&&l(1)-l(2)>15}
  /* Referenzbild; nach dem Ausrichten mitten im Spiel mit der aktuellen Stellung.
     empty: optional ein Bild des leeren Bretts, dann ist der Untergrund überall bekannt. */
  begin(img,fen=START,empty=this.emptyImg){
    this.fen0=fen;const b=boardOf(fen),g=this.g,L=this.render(g,b);this.S=this.classStats(g,L,img);
    const bg=this.bg=new Uint8ClampedArray(img.length),known=this.since=new Uint16Array(this.w*this.h).fill(65535);
    this.emptyImg=empty;
    if(empty){const e=this.align({img,beam:[{fen}]},empty,0,L);for(const p of g.roi){known[p]=0;for(let c=0;c<3;c++)bg[p*3+c]=e[p*3+c]}}
    const off=this.settle(img,b,L),L2=this.render(g,b,off);this.S=this.classStats(g,L2,img);
    for(const p of g.roi)if(!L[p]&&!L2[p]){known[p]=0;bg[p*3]=img[p*3];bg[p*3+1]=img[p*3+1];bg[p*3+2]=img[p*3+2]}
    this.steps=[{img,beam:[{fen,off,score:0,path:null}]}];this.forced=[];
  }
  settle(img,b,L0){            // tatsächliche Ablage jeder Figur im Startbild bestimmen
    const g=this.g,S=this.S,off=new Uint8Array(64),ll=(p,m,x)=>{let l=0;for(let c=0;c<3;c++){const d=img[p*3+c]-S[m].m[c],v=S[m].v[c]*x+80;l-=d*d/(2*v)+.5*Math.log(v)}return l},
      ground=p=>{if(this.since[p]===0){let l=0;for(let c=0;c<3;c++){const d=img[p*3+c]-this.bg[p*3+c];l-=d*d/500+.5*Math.log(250)}return l}return g.ground[p]?ll(p,g.ground[p],1.2):null};
    for(const s of g.order){const c=b[s];if(!c)continue;const t=c.toLowerCase(),m=c!==t?3:4,sc=OFF.map((_,o)=>{let v=0;const M=g.mask(t,s,o);
        for(const p of M){const o2=L0[p]&127;if(o2&&o2!==s+1)continue;const e=ground(p);if(e!==null)v+=Math.max(-3,Math.min(3,ll(p,m,1)-e))}return v/g.pa});
      let k=0;for(let o=1;o<OFF.length;o++)if(sc[o]>sc[k])k=o;off[s]=sc[k]>sc[0]+.12?k:0}
    return off;
  }
  align(prev,img,k,L){          // kleine Kameraverschiebung und Lichtänderung ausgleichen
    const {w,h}=this,roi=this.g.roi,old=prev.img;L=L||this.render(this.g,boardOf(prev.beam[0].fen),prev.beam[0].off);
    // Licht wird am unveränderlichen leeren Brett verankert, sonst driftet die Helligkeit über die Partie
    const base=old.slice();for(const p of roi)if(this.since[p]<k&&!L[p]){const q=p*3;base[q]=this.bg[q];base[q+1]=this.bg[q+1];base[q+2]=this.bg[q+2]}
    const sad=(im,dx,dy,step)=>{let s=0,n=0;for(let i=0;i<roi.length;i+=step){const p=roi[i],x=p%w+dx,y=(p/w|0)+dy;
      if(x<0||y<0||x>=w||y>=h)continue;const q=(y*w+x)*3;s+=Math.min(60,Math.abs(base[p*3]-im[q])+Math.abs(base[p*3+1]-im[q+1]));n++}return s/n};
    const slide=(im,plan)=>{let b=[0,0,sad(im,0,0,7)*.97];for(const r of plan){const o=b;for(let dy=-r[0];dy<=r[0];dy+=r[1])for(let dx=-r[0];dx<=r[0];dx+=r[1]){
      const s=sad(im,o[0]+dx,o[1]+dy,7);if(s<b[2])b=[o[0]+dx,o[1]+dy,s]}}return b};
    let b=slide(img,[[12,4],[3,2],[1,1]]),src=img,move=Math.hypot(b[0],b[1]),how='versatz';
    // Genauer: Feldkreuzungen im neuen Bild suchen und das Bild auf die Ausgangslage zurückrechnen (Drehung, Zoom, Kippen)
    if(this.refine&&this.cs&&(b[2]>10||b[0]||b[1])){const from=this.cs.map(c=>[c[0]+b[0],c[1]+b[1]]),to=this.refine(img,from);
      if(to!==from){const H=homography(this.cs,to),W=new Uint8ClampedArray(img.length);
        if(H){for(let i=0;i<roi.length;i++){const p=roi[i],x=p%w,y=p/w|0,d=H[6]*x+H[7]*y+1,X=Math.max(0,Math.min(w-1.01,(H[0]*x+H[1]*y+H[2])/d)),Y=Math.max(0,Math.min(h-1.01,(H[3]*x+H[4]*y+H[5])/d)),u=X|0,v=Y|0,a=X-u,e=Y-v,q=(v*w+u)*3;
            for(let c=0;c<3;c++)W[p*3+c]=(img[q+c]*(1-a)+img[q+3+c]*a)*(1-e)+(img[q+w*3+c]*(1-a)+img[q+w*3+3+c]*a)*e}
          const f=slide(W,[[1,1]]);if(f[2]<b[2]){b=f;src=W;how='gitter';move=Math.max(...to.map((t,i)=>Math.hypot(t[0]-this.cs[i][0],t[1]-this.cs[i][1])))}}}}
    img=src;const [dx,dy]=b,G=12,cell=Math.ceil(Math.max(w,h)/G),R=[];
    for(let i=0;i<roi.length;i+=3){const p=roi[i],x=p%w+dx,y=(p/w|0)+dy;if(x<0||y<0||x>=w||y>=h)continue;
      const q=(y*w+x)*3,u=base[p*3]+base[p*3+1]+base[p*3+2],v=img[q]+img[q+1]+img[q+2];
      if(u>60&&v>10&&u<740&&v<750){const k=((p/w|0)/cell|0)*G+(p%w/cell|0);(R[k]=R[k]||[]).push(Math.log(v/u))}}
    const cellR=[];for(let k=0;k<G*G;k++)cellR[k]=R[k]&&R[k].length>25?median(R[k]):NaN;
    const all=median(cellR.filter(v=>!isNaN(v)))||0,sm=[];
    for(let k=0;k<G*G;k++){const x=k%G,y=k/G|0,a=[];
      for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++)if(x+i>=0&&x+i<G&&y+j>=0&&y+j<G){const v=cellR[(y+j)*G+x+i];if(!isNaN(v))a.push(v)}
      sm[k]=a.length>4?median(a):all}
    // Farbstich (Weißabgleich) je Farbkanal
    const wb=[[],[],[]];for(let i=0;i<roi.length;i+=9){const p=roi[i],x=p%w+dx,y=(p/w|0)+dy;if(x<0||y<0||x>=w||y>=h)continue;const q=(y*w+x)*3,u=base[p*3]+base[p*3+1]+base[p*3+2],v=img[q]+img[q+1]+img[q+2];
      if(u>120&&v>60&&u<700&&v<720)for(let c=0;c<3;c++)wb[c].push(Math.log((img[q+c]+1)/v*u/(base[p*3+c]+1)))}
    const cw=wb.map(a=>a.length>200?Math.exp(-Math.max(-.35,Math.min(.35,median(a)))):1);
    const out=new Uint8ClampedArray(img.length);
    for(let i=0;i<roi.length;i++){const p=roi[i],px=p%w,py=p/w|0,x=Math.min(w-1,Math.max(0,px+dx)),y=Math.min(h-1,Math.max(0,py+dy)),q=(y*w+x)*3;
      const fx=Math.max(0,Math.min(G-1.001,px/cell-.5)),fy=Math.max(0,Math.min(G-1.001,py/cell-.5)),ix=fx|0,iy=fy|0,ax=fx-ix,ay=fy-iy,k=iy*G+ix;
      const g=Math.exp(-((sm[k]*(1-ax)+sm[k+1]*ax)*(1-ay)+(sm[k+G]*(1-ax)+sm[k+G+1]*ax)*ay));
      out[p*3]=img[q]*g*cw[0];out[p*3+1]=img[q+1]*g*cw[1];out[p*3+2]=img[q+2]*g*cw[2]}
    out.shift=[dx,dy];out.info={how,move:+move.toFixed(1),sad:+b[2].toFixed(1),gain:+all.toFixed(2),wb:cw.map(v=>+v.toFixed(2))};return out;
  }
  shade(old,img){
    const {w,h}=this,g=this.g,I=new Float64Array((w+1)*(h+1)),J=new Float64Array((w+1)*(h+1)),A=new Float32Array(w*h),B=new Float32Array(w*h);
    for(const p of g.roi){A[p]=old[p*3]+old[p*3+1]+old[p*3+2]+6;B[p]=img[p*3]+img[p*3+1]+img[p*3+2]+6}
    for(let y=0;y<h;y++){let a=0,b=0;for(let x=0;x<w;x++){a+=A[y*w+x];b+=B[y*w+x];const k=(y+1)*(w+1)+x+1;I[k]=I[k-w-1]+a;J[k]=J[k-w-1]+b}}
    const a=g.P(3.5,4,0),b=g.P(4.5,4,0),R=Math.max(4,Math.round(Math.hypot(a[0]-b[0],a[1]-b[1])*.42)),F=new Float32Array(w*h);
    for(const p of g.roi){const x=p%w,y=p/w|0,x0=Math.max(0,x-R),x1=Math.min(w,x+R+1),y0=Math.max(0,y-R),y1=Math.min(h,y+R+1),q=M=>M[y1*(w+1)+x1]-M[y0*(w+1)+x1]-M[y1*(w+1)+x0]+M[y0*(w+1)+x0],i=q(I);
      F[p]=i>0?Math.max(.6,Math.min(1.6,q(J)/i)):1}
    return F;
  }
  delta(old,img,F){            // Bildänderung je Pixel, Schatten zählt nicht
    const D=new Uint16Array(this.w*this.h);for(const p of this.g.roi){const q=p*3,f=F[p];
      D[p]=Math.min(Math.abs(img[q]-old[q])+Math.abs(img[q+1]-old[q+1])+Math.abs(img[q+2]-old[q+2]),12+Math.abs(img[q]-old[q]*f)+Math.abs(img[q+1]-old[q+1]*f)+Math.abs(img[q+2]-old[q+2]*f))}
    return D;
  }
  changed(old,img){            // Zahl deutlich veränderter Pixel, in Vielfachen einer Bauernfläche
    const roi=this.g.roi;let n=0;for(let i=0;i<roi.length;i+=2){const q=roi[i]*3;
      if(Math.abs(img[q]-old[q])+Math.abs(img[q+1]-old[q+1])+Math.abs(img[q+2]-old[q+2])>75)n++}
    return 2*n/this.g.pa;
  }
  hidden(old,img,dl){          // große zusammenhängende Änderung = Hand oder Arm im Bild
    {let n=0;for(const p of this.g.roi)if(dl[p]>75)n++;if(n/this.g.pa<5)return null}
    const {w,h}=this,D=4,cw=Math.ceil(w/D),chh=Math.ceil(h/D),cnt=new Uint8Array(cw*chh),lab=new Int32Array(cw*chh);
    for(const p of this.g.roi){if(dl[p]>60)cnt[((p/w|0)/D|0)*cw+(p%w/D|0)]++}
    const limit=2*this.g.ka/(D*D),mask=new Uint8Array(w*h);let id=0,hit=0;
    for(let s=0;s<cnt.length;s++){if(cnt[s]<7||lab[s])continue;id++;const st=[s],cells=[];lab[s]=id;
      while(st.length){const c=st.pop();cells.push(c);const x=c%cw,y=c/cw|0;
        for(const [a,b] of[[1,0],[-1,0],[0,1],[0,-1]]){const X=x+a,Y=y+b,k=Y*cw+X;if(X>=0&&Y>=0&&X<cw&&Y<chh&&cnt[k]>=7&&!lab[k]){lab[k]=id;st.push(k)}}}
      if(cells.length>limit){hit+=cells.length;for(const c of cells){const x=c%cw,y=c/cw|0;
        for(let j=-3;j<D+3;j++)for(let i=-3;i<D+3;i++){const X=x*D+i,Y=y*D+j;if(X>=0&&Y>=0&&X<w&&Y<h)mask[Y*w+X]=1}}}}
    return hit?{mask,share:hit*D*D/this.g.roi.length}:null;
  }
  push(img,forced,expect){            // neues Bild nach einem Zug
    const k=this.steps.length,a=this.align(this.steps[k-1],img,k);
    this.steps.push({img:a});this.forced[k]=forced;this.decode(k,true,expect);const r=this.result();r.odd=this.steps[k].odd;return r;
  }
  decode(k,check,expect){
    const g=this.g,S=this.S,bg=this.bg,since=this.since,prev=this.steps[k-1],cur=this.steps[k],old=prev.img,img=cur.img,roi=g.roi,want=this.forced[k];
    const next=new Map(),C=3;for(let p=0;p<since.length;p++)if(since[p]!==65535&&since[p]>=k)since[p]=65535;
    // Kosten je Pixel vorab: "unverändert" sowie "zeigt jetzt Klasse x"
    const fs=this.shade(old,img),dl=this.delta(old,img,fs),GEN=-13.1;cur.delta=dl;
    const NV=process_noise(old,img,fs,roi);cur.noise=+NV.toFixed(0);
    const WV=Math.max(120,NV),LN=1.5*Math.log(NV),LW=1.5*Math.log(WV)+WIDE,BV=Math.max(60,NV*1.6),LB=1.5*Math.log(BV);
    const PV=S.map(s=>s.v.map(v=>v+80)),PL=PV.map(v=>.5*(Math.log(v[0])+Math.log(v[1])+Math.log(v[2]))),GV=S.map(s=>s.v.map(v=>v*1.3+80)),GL=GV.map(v=>.5*(Math.log(v[0])+Math.log(v[1])+Math.log(v[2])));
    const n=roi.length,unch=new Float32Array(n),E=[1,2,3,4].map(()=>new Float32Array(n));
    for(let i=0;i<n;i++){const p=roi[i]*3,pi=roi[i];let u=0;
      for(let c=0;c<3;c++){const d=img[p+c]-old[p+c];u-=d*d/(2*NV)}u-=LN;{let q=0;for(let c=0;c<3;c++){const d=img[p+c]-old[p+c];q-=d*d/(2*WV)}q-=LW;if(q>u)u=q}
      {const f=fs[pi];let t=-SH;                       // Schatten: großflächig dunkler oder heller, Muster bleibt gleich
        for(let c=0;c<3;c++){const d=img[p+c]-old[p+c]*f;t-=d*d/(2*NV)}t-=LN;if(t>u)u=t}
      unch[i]=u;
      // e: wie deutlich müsste man den Wechsel sehen? Dunkel auf dunkel darf kaum gegen den Zug sprechen.
      for(const m of[3,4]){let l=0,e=0;for(let c=0;c<3;c++){const d=img[p+c]-S[m].m[c],v=PV[m][c],o=old[p+c]-S[m].m[c];l-=d*d/(2*v);e+=o*o/(2*v)}l-=PL[m];
        l=Math.max(l,GEN);E[m-1][i]=Math.max(-Math.min(C,NEG+e),Math.min(C,l-u))}
      let l=0,e=0;const gr=g.ground[pi];
      if(since[pi]<k){for(let c=0;c<3;c++){const d=img[p+c]-bg[p+c],o=old[p+c]-bg[p+c];l-=d*d/(2*BV);e+=o*o/(2*BV)}l-=LB}
      else if(gr){for(let c=0;c<3;c++){const d=img[p+c]-S[gr].m[c],v=GV[gr][c],o=old[p+c]-S[gr].m[c];l-=d*d/(2*v);e+=o*o/(2*v)}l-=GL[gr];l=Math.max(l,GEN)}
      else l=u;
      E[0][i]=Math.max(-Math.min(C,NEG+e),Math.min(C,l-u));
    }
    const area=g.pa,hid=this.hidden(old,img,dl);cur.hidden=hid&&hid.share;
    if(hid)for(let i=0;i<n;i++){const p=roi[i];if(hid.mask[p]){for(const e of E)e[i]=0;img[p*3]=old[p*3];img[p*3+1]=old[p*3+1];img[p*3+2]=old[p*3+2]}}
    const at=new Int32Array(this.w*this.h).fill(-1);for(let i=0;i<n;i++)at[roi[i]]=i;
    const U=this.U=new Float32Array(n);U.set(unch);
    const cand=[];
    for(const hyp of prev.beam){
      const ch=new ChessLib(hyp.fen);hyp.b=hyp.b||boardOf(hyp.fen);hyp.L=hyp.seen||this.render(g,hyp.b,hyp.off);   // seen: zuletzt sichtbarer Stand je Pixel
      for(const m of ch.moves({verbose:true})){if(want&&m.san!==want)continue;const c=this.plan(hyp,m);c.s=this.quick(c,E,n);cand.push(c)}
    }
    // Zweite Stufe: für die besten Kandidaten Ablage und Aussehen der gezogenen Figur genau vergleichen
    cand.sort((a,b)=>b.hyp.score+b.s-a.hyp.score-a.s);
    const done=new Map();let left=want?99:26;
    for(const c of cand){const id=c.m.san+c.m.from,d=done.get(id);
      if(d){c.s+=d.gain;c.off=c.off.slice();for(const [k,o] of d.set)c.off[k]=o}
      else{if(left--<=0)continue;const q=c.s;this.fine(c,E,old,img,n,hid,C);done.set(id,{gain:c.s-q,set:c.parts.map(p=>[p[1],c.off[p[1]]])})}
      const m=c.m,s=c.s-(m.promotion&&m.promotion!=='q'&&m.san!==expect?1:0)+(m.san===expect?1.5:0),   // Bot-Zug: wir wissen, was kommen sollte
       score=c.hyp.score+(want?0:s),key=m.after,o=next.get(key);let seen;
      if(hid){seen=this.render(g,c.b,c.off);for(let i=0;i<n;i++){const p=roi[i];if(hid.mask[p])seen[p]=c.hyp.L[p]}}
      if(!o||o.score<score)next.set(key,{fen:m.after,b:c.b,off:c.off,score,seen,path:{san:m.san,from:m.from,to:m.to,own:s,prev:c.hyp.path}})}
    if(check&&!want&&(!hid||hid.share<.12))cur.odd=this.odd(prev.beam[0],full0(cand,prev.beam[0]),E,old,img,n,C,dl);
    let list=[...next.values()].sort((a,b)=>b.score-a.score).slice(0,30);
    if(ABS&&!hid&&list.length>1){                    // Gesamtabgleich: passt die ganze Stellung zum Bild? Holt auch frühere Irrtümer zurück
      const A=[0,1,2].map(()=>new Float32Array(n));for(let i=0;i<n;i++){const pi=roi[i],p=pi*3,gr=g.ground[pi],F=(m,ex)=>{let l=0;for(let c=0;c<3;c++){const d=img[p+c]-S[m].m[c],v=S[m].v[c]*ex+80;l-=d*d/(2*v)+.5*Math.log(v)}return l};
        const w0=F(3,1),b0=F(4,1);let e0;if(since[pi]<k){e0=0;const a=bg[p]+bg[p+1]+bg[p+2]+3,b=img[p]+img[p+1]+img[p+2]+3,f=Math.max(.68,Math.min(1.45,b/a));for(let c=0;c<3;c++){const d=img[p+c]-bg[p+c]*f;e0-=d*d/400+.5*Math.log(200)}}else e0=gr?F(gr,1.3):(w0+b0)/2;
        const mx=Math.max(w0,b0,e0);A[0][i]=Math.max(-3,e0-mx);A[1][i]=Math.max(-3,w0-mx);A[2][i]=Math.max(-3,b0-mx)}
      const Ls=list.map(o=>this.render(g,o.b,o.off)),B=Ls[0];
      list.forEach((o,j)=>{const L=Ls[j];let s=0;if(j)for(let i=0;i<n;i++){const p=roi[i],l=L[p],q=B[p];if((l?(l&128?1:2):0)!==(q?(q&128?1:2):0))s+=A[l?(l&128?1:2):0][i]-A[q?(q&128?1:2):0][i]}o.score+=ABS*s/area});
      list.sort((a,b)=>b.score-a.score)}
    cur.beam=list.slice(0,hid?30:BEAM);for(const h of prev.beam)h.L=null;
    if(!cur.beam.length){cur.beam=prev.beam;cur.dead=true}
    const L=this.render(g,boardOf(cur.beam[0].fen),cur.beam[0].off);
    for(let i=0;i<n;i++){const p=roi[i];if(L[p]||since[p]<k||hid&&hid.mask[p])continue;const q=p*3;since[p]=k;for(let c=0;c<3;c++)bg[q+c]=img[q+c]}
  }
  plan(hyp,m){                 // Stellung nach dem Zug samt Ablage; parts: welche Figuren dabei bewegt werden
    const b=boardOf(m.after),off=hyp.off.slice(),i=q=>(q.charCodeAt(1)-49)*8+q.charCodeAt(0)-97,f=i(m.from),t=i(m.to),parts=[[f,t]];
    if(m.flags){if(/k/.test(m.flags))parts.push([f+3,f+1]);if(/q/.test(m.flags))parts.push([f-4,f-1])}
    for(const p of parts)off[p[1]]=0;return{hyp,m,b,off,parts};
  }
  touched(c,wideTo){           // Bildstellen, an denen sich durch den Zug überhaupt etwas ändern kann
    const g=this.g,h=c.hyp,id=++this.stampId,out=[],add=m=>{for(let i=0;i<m.length;i++){const p=m[i];if(this.stamp[p]!==id){this.stamp[p]=id;const k=g.at[p];if(k>=0)out.push(k)}}};
    if(h.seen)return null;
    for(let s=0;s<64;s++){const a=h.b[s],b=c.b[s];if(a===b&&h.off[s]===c.off[s])continue;if(a)add(g.mask(a.toLowerCase(),s,h.off[s]));if(b)add(g.mask(b.toLowerCase(),s,c.off[s]))}
    if(wideTo)for(const [,t] of c.parts)if(c.b[t])for(let o=0;o<OFF.length;o++)add(g.mask(c.b[t].toLowerCase(),t,o));
    return out;
  }
  quick(c,E,n){const roi=this.g.roi,L0=c.hyp.L,T=this.touched(c),N=T?T.length:n,L1=this.render(this.g,c.b,c.off,this.tmpL);let s=0;
    for(let j=0;j<N;j++){const i=T?T[j]:j,p=roi[i],l=L1[p];if(l!==L0[p])s+=l?(l&128?E[2][i]:E[3][i]):E[0][i]}return s/this.g.pa}
  fine(c,E,old,img,n,hid,C){
    const g=this.g,roi=g.roi,w=this.w,L0=c.hyp.L,U=this.U,V=300,K=1.5*Math.log(V);let best=null;
    const maps=(t,f,o0,to,o)=>{const S=g.frame(t,f,o0),F=g.frame(t,to,o);if(S.l<S.R*1.3||F.l<S.R*1.3){S.n=[S.R,0];S.d=[0,-S.R];F.n=[F.R,0];F.d=[0,-F.R]}const D=F.n[0]*F.d[1]-F.n[1]*F.d[0];return{S,F,D,lab:0}};
    const T=this.touched(c,true),N=T?T.length:n,run=off=>{const L1=this.render(g,c.b,off,this.tmpL),M={};
      for(const [f,to] of c.parts){const pc=c.hyp.b[f],t=pc&&pc.toLowerCase();if(!t||c.b[to]!==pc)continue;const x=maps(t,f,c.hyp.off[f],to,off[to]);x.lab=(f+1)|(pc!==t?128:0);M[to+1]=x}
      let s=0;for(let j=0;j<N;j++){const i=T?T[j]:j,p=roi[i],l=L1[p];if(l===L0[p])continue;if(hid&&hid.mask[p])continue;
        let e=l?(l&128?E[2][i]:E[3][i]):E[0][i];const x=l&&M[l&127];
        if(x){const ex=p%w-x.F.b[0],ey=(p/w|0)-x.F.b[1],a=(ex*x.F.d[1]-ey*x.F.d[0])/x.D,q=(x.F.n[0]*ey-x.F.n[1]*ex)/x.D,X=Math.round(x.S.b[0]+a*x.S.n[0]+q*x.S.d[0]),Y=Math.round(x.S.b[1]+a*x.S.n[1]+q*x.S.d[1]),P=Y*w+X;
          if(X>=0&&X<w&&L0[P]===x.lab){let v=-K,r=0;for(let k=0;k<3;k++){const d=img[p*3+k]-old[P*3+k],o=old[p*3+k]-old[P*3+k];v-=d*d/(2*V);r+=o*o/(2*V)}
            v=Math.max(-Math.min(C,NEG+r),Math.min(C,v-U[i]));e=SPR*Math.max(v,e)+(1-SPR)*Math.min(v,e)}}
        s+=e}
      return s/g.pa};
    let off=c.off;best=run(off);
    for(const [,to] of c.parts)for(let o=1;o<OFF.length;o++){const t=off.slice();t[to]=o;const s=run(t);if(s>best+.02){best=s;off=t}}
    c.s=best;c.off=off;
  }
  /* Passt kein legaler Zug? Dann prüfen, ob eine Figur regelwidrig gezogen wurde oder gar keine. */
  odd(hyp,legal,E,old,img,n,C,dl){
    const g=this.g,roi=g.roi,b0=hyp.b,L0=hyp.L,best=legal?legal.s:-9;let tot=0;for(let i=0;i<n;i++)if(dl[roi[i]]>60)tot++;tot/=g.pa;
    
    const sq=[],act=new Float32Array(64);for(let s=0;s<64;s++){const M=g.masks.p[s];let c=0;for(const p of M)if(dl[p]>45)c++;act[s]=c/M.length}
    const mk=(f,t)=>{const b=b0.slice(),off=hyp.off.slice();b[t]=b[f];b[f]=null;off[t]=0;return{hyp,b,off,parts:[[f,t]],f,t,m:{}}};
    const ch=new ChessLib(hyp.fen),nm=s=>'abcdefgh'[s%8]+((s>>3)+1),ok=new Set(ch.moves({verbose:true}).map(m=>m.from+m.to)),white=ch.turn()==='w',isW=c=>c!==c.toLowerCase();
    const rem=[];for(let f=0;f<64;f++)if(b0[f]){const b=b0.slice();b[f]=null;const s=this.quick({hyp,b,off:hyp.off},E,n);if(s>.12)rem.push([s,f])}
    rem.sort((a,b)=>b[0]-a[0]);const to=[...act.keys()].filter(s=>act[s]>.18).sort((a,b)=>act[b]-act[a]).slice(0,9),list=[];
    for(const [rs,f] of rem.slice(0,4))for(const t of to)if(t!==f&&!ok.has(nm(f)+nm(t))){const c=mk(f,t);c.r=rs;c.s=this.quick(c,E,n);list.push(c)}
    list.sort((a,b)=>b.s-a.s);let w=null;for(const c of list.slice(0,6)){this.fine(c,E,old,img,n,null,C);if(!w||c.s>w.s)w=c}
    if(!w)return{kind:best<-.3?'none':null,best,tot};
    const add=w.s-w.r,pc=b0[w.f],q={from:nm(w.f),to:nm(w.t),piece:pc,score:w.s,add,best,tot};
    const mine0=isW(pc)===white,gap=mine0?1:2;if(b0[w.t]&&isW(b0[w.t])===isW(pc)||!(w.s>best+gap&&w.s>1.35*best&&w.r>.3&&add>.3&&w.s>1))return{kind:best<-.3&&w.s<1?'none':null,...q};
    const mine=isW(pc)===white,t=pc.toLowerCase();q.kind='illegal';
    if(!mine)q.why='color';else if(b0[w.t]&&isW(b0[w.t])===white)q.why='own';else if(pc.toLowerCase()==='k'&&(w.f===4||w.f===60)&&Math.abs(w.t-w.f)===2)q.why='castle';else q.why=this.reach(b0,w.f,w.t)?(ch.isCheck()?'check':'pin'):'move';
    return q;
  }
  reach(b,f,t){                // könnte die Figur so ziehen, wenn Schach keine Rolle spielte?
    const c=b[f],w=c!==c.toLowerCase(),dx=t%8-f%8,dy=(t>>3)-(f>>3),ax=Math.abs(dx),ay=Math.abs(dy);
    const free=()=>{const sx=Math.sign(dx),sy=Math.sign(dy);for(let i=1;i<Math.max(ax,ay);i++)if(b[f+i*sx+i*sy*8])return false;return true};
    switch(c.toLowerCase()){case'n':return ax*ay===2;case'k':return Math.max(ax,ay)===1;case'b':return ax===ay&&free();case'r':return ax*ay===0&&free();case'q':return(ax===ay||ax*ay===0)&&free();
      default:{const d=w?1:-1;return b[t]?ax===1&&dy===d:ax===0&&(dy===d||dy===2*d&&(f>>3)===(w?1:6)&&!b[f+8*d])}}
  }
  setMove(ply,san){            // Korrektur: ab diesem Halbzug neu auswerten
    this.forced[ply]=san;for(let k=ply;k<this.steps.length;k++){this.steps[k].dead=false;this.decode(k)}return this.result();
  }
  rebase(fen){                 // Ausgangsstellung hat sich durch eine Korrektur davor geändert
    if(fen===this.fen0)return;const steps=this.steps,forced=this.forced;this.begin(steps[0].img,fen);
    for(let k=1;k<steps.length;k++){steps[k].dead=false;this.steps.push(steps[k]);this.forced[k]=undefined;this.decode(k)}
  }
  outline(fen){const T=this.steps&&this.steps[this.steps.length-1],h=T&&T.beam[0],L=this.render(this.g,boardOf(fen),h&&h.fen===fen?h.off:null),o=[],w=this.w;for(const p of this.g.roi)if(L[p]!==L[p+1]||L[p]!==L[p+w])o.push(p);return Int32Array.from(o)}
  drop(ply){                   // Bild ohne Zug entfernen
    this.steps.splice(ply,1);this.forced.splice(ply,1);
    for(let k=ply;k<this.steps.length;k++){this.steps[k].dead=false;this.decode(k)}return this.result();
  }
  result(){
    const N=this.steps.length-1,last=this.steps[N];if(!N)return{moves:[],fen:this.fen0,alts:[]};
    const path=h=>{const a=[];for(let p=h.path;p;p=p.prev)a.push(p);return a.reverse()};
    const top=path(last.beam[0]),others=last.beam.slice(1).map(h=>({m:path(h),d:last.beam[0].score-h.score}));
    let bad=null;
    const moves=top.map((m,i)=>{
      let margin=Infinity;for(const o of others)if(o.m[i]&&(o.m[i].san!==m.san))margin=Math.min(margin,o.d);
      const fixed=!!this.forced[i+1],sure=fixed||(margin>1&&m.own>.4);
      return{san:m.san,from:m.from,to:m.to,margin,own:m.own,sure,fixed}});
    this.steps.forEach((s,k)=>{if(s.dead&&bad===null)bad=k});
    const alts=[...new Set(last.beam.map(h=>h.path&&h.path.san))].filter(Boolean);
    const dbg={img:last.img.info,hidden:last.hidden||0,noise:last.noise,top:last.beam.slice(0,6).map(h=>[h.path.san,+h.score.toFixed(2),+h.path.own.toFixed(2)]),off:Array.from(last.beam[0].off||[]).join('')};
    return{moves,fen:last.beam[0].fen,alts,bad,move:last.img.info?last.img.info.move:0,dbg};
  }
}
Vision.sortCorners=sortCorners;Vision.solve=solve;Vision.boardOf=boardOf;Vision.START=START;
if(typeof module!=='undefined'&&module.exports)module.exports=Vision;else root.Vision=Vision;
})(typeof window!=='undefined'?window:globalThis);
