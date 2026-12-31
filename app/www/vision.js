/* Zugerkennung per Vorher-Nachher-Vergleich.
   Brettkoordinaten: X = Linie (a=0..8), Y = Reihe (1=0..8), Z = Höhe, Einheit = ein Feld.
   Aus den vier Brettecken wird die Kameralage berechnet. Damit lässt sich für jede Stellung vorhersagen,
   welche Pixel welche Figur zeigt (inklusive Verdeckung). Für jeden legalen Zug wird geprüft,
   wie gut die vorhergesagte Änderung zur tatsächlichen Bildänderung passt. */
(function(root){
const ChessLib=root.Chess||(typeof require!=='undefined'?require('./chess.js').Chess:null);
const START='rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const HEIGHT={p:.95,r:1.15,n:1.25,b:1.4,q:1.55,k:1.8};
const PROFILE=[[0,.3],[.35,.27],[.6,.2],[.85,.23],[1,.13]];   // [Anteil der Höhe, Radius]
const BEAM=10,NEG=.3;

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

class Vision{
  // o: Zoom z und Lage der optischen Achse (px,py) im Bildausschnitt; wide = unbekanntes Weitwinkelobjektiv
  constructor(w,h,o={}){this.w=w;this.h=h;this.z=o.z||1;this.px=o.px??w/2;this.py=o.py??h/2;this.wide=!!o.wide}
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
    for(const k in HEIGHT)g.masks[k]=Array.from({length:64},(_,s)=>{
      const x=s%8+.5,y=(s>>3)+.5,H=HEIGHT[k]*g.hs,set=new Set(),
        rings=PROFILE.map(([z,r])=>Array.from({length:12},(_,i)=>g.P(x+r*Math.cos(i*Math.PI/6),y+r*Math.sin(i*Math.PI/6),z*H)));
      for(let i=1;i<rings.length;i++)this.fillPoly(hull(rings[i-1].concat(rings[i])),p=>set.add(p));
      return Int32Array.from(set)});
    g.pa=Math.max(1,g.masks.p.reduce((a,m)=>a+m.length,0)/64);g.ka=Math.max(...g.masks.k.map(m=>m.length));
    g.order=Array.from({length:64},(_,s)=>s).sort((p,q)=>
      Math.hypot(q%8+.5-g.cam[0],(q>>3)+.5-g.cam[1])-Math.hypot(p%8+.5-g.cam[0],(p>>3)+.5-g.cam[1]));
    let roi=new Uint8Array(w*h);for(let i=0;i<w*h;i++)roi[i]=gl[i]?1:0;
    for(const s of g.order)for(const p of g.masks.k[s])roi[p]=1;
    g.roi=[];for(let i=0;i<w*h;i++)if(roi[i])g.roi.push(i);g.roi=Int32Array.from(g.roi);
    return g;
  }
  render(g,b){                 // Bit 7 = Weiß, Bits 0-6 = Feld+1; 0 = Boden
    const L=new Uint8Array(this.w*this.h);
    for(const s of g.order){const c=b[s];if(!c)continue;const lo=c.toLowerCase(),v=(s+1)|(c!==lo?128:0),m=g.masks[lo][s];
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
    for(const f of this.wide?[.35,.45,.55,.65,.72,.8,.9,1.05]:[.65,.72,.8,.9,1.05])for(const hs of[.75,1,1.25])test(rot,f,hs);
    const {f,hs}=best;for(const df of[.95,1,1.05])for(const dh of[-.12,0,.12])test(rot,f*df,hs+dh);
    const S=best.S,lum=k=>(S[k].m[0]+S[k].m[1]+S[k].m[2])/3;
    this.g=best.g;this.S=S;
    this.info={elev:best.g.elev,rot,f:best.f,hs:best.hs,cost:best.cost,
      ok:this.judge(S),contrast:lum(2)-lum(4)};
    return this.info;
  }
  judge(S){const l=k=>(S[k].m[0]+S[k].m[1]+S[k].m[2])/3;return l(3)-l(4)>25&&l(1)-l(2)>15}
  begin(img,fen=START){        // Referenzbild; nach dem Ausrichten mitten im Spiel mit der aktuellen Stellung
    this.fen0=fen;const L=this.render(this.g,boardOf(fen));this.S=this.classStats(this.g,L,img);
    const bg=this.bg=new Uint8ClampedArray(img.length),known=this.since=new Uint16Array(this.w*this.h).fill(65535);
    for(const p of this.g.roi)if(!L[p]){known[p]=0;bg[p*3]=img[p*3];bg[p*3+1]=img[p*3+1];bg[p*3+2]=img[p*3+2]}
    this.steps=[{img,beam:[{fen,score:0,path:null}]}];this.forced=[];
  }
  align(prev,img,k){            // kleine Kameraverschiebung und Lichtänderung ausgleichen
    const {w,h}=this,roi=this.g.roi,old=prev.img,L=this.render(this.g,boardOf(prev.beam[0].fen));
    // Licht wird am unveränderlichen leeren Brett verankert, sonst driftet die Helligkeit über die Partie
    const base=old.slice();for(const p of roi)if(this.since[p]<k&&!L[p]){const q=p*3;base[q]=this.bg[q];base[q+1]=this.bg[q+1];base[q+2]=this.bg[q+2]}
    const sad=(dx,dy,step)=>{let s=0,n=0;for(let i=0;i<roi.length;i+=step){const p=roi[i],x=p%w+dx,y=(p/w|0)+dy;
      if(x<0||y<0||x>=w||y>=h)continue;const q=(y*w+x)*3;s+=Math.min(60,Math.abs(base[p*3]-img[q])+Math.abs(base[p*3+1]-img[q+1]));n++}return s/n};
    let b=[0,0,sad(0,0,7)*.97];
    for(const r of[[8,4],[3,2],[1,1]]){const o=b;for(let dy=-r[0];dy<=r[0];dy+=r[1])for(let dx=-r[0];dx<=r[0];dx+=r[1]){
      const s=sad(o[0]+dx,o[1]+dy,7);if(s<b[2])b=[o[0]+dx,o[1]+dy,s]}}
    const [dx,dy]=b,G=12,cell=Math.ceil(Math.max(w,h)/G),R=[];
    for(let i=0;i<roi.length;i+=3){const p=roi[i],x=p%w+dx,y=(p/w|0)+dy;if(x<0||y<0||x>=w||y>=h)continue;
      const q=(y*w+x)*3,u=base[p*3]+base[p*3+1]+base[p*3+2],v=img[q]+img[q+1]+img[q+2];
      if(u>60&&v>10&&u<740&&v<750){const k=((p/w|0)/cell|0)*G+(p%w/cell|0);(R[k]=R[k]||[]).push(Math.log(v/u))}}
    const cellR=[];for(let k=0;k<G*G;k++)cellR[k]=R[k]&&R[k].length>25?median(R[k]):NaN;
    const all=median(cellR.filter(v=>!isNaN(v)))||0,sm=[];
    for(let k=0;k<G*G;k++){const x=k%G,y=k/G|0,a=[];
      for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++)if(x+i>=0&&x+i<G&&y+j>=0&&y+j<G){const v=cellR[(y+j)*G+x+i];if(!isNaN(v))a.push(v)}
      sm[k]=a.length>4?median(a):all}
    const out=new Uint8ClampedArray(img.length);
    for(let i=0;i<roi.length;i++){const p=roi[i],px=p%w,py=p/w|0,x=Math.min(w-1,Math.max(0,px+dx)),y=Math.min(h-1,Math.max(0,py+dy)),q=(y*w+x)*3;
      const fx=Math.max(0,Math.min(G-1.001,px/cell-.5)),fy=Math.max(0,Math.min(G-1.001,py/cell-.5)),ix=fx|0,iy=fy|0,ax=fx-ix,ay=fy-iy,k=iy*G+ix;
      const g=Math.exp(-((sm[k]*(1-ax)+sm[k+1]*ax)*(1-ay)+(sm[k+G]*(1-ax)+sm[k+G+1]*ax)*ay));
      out[p*3]=img[q]*g;out[p*3+1]=img[q+1]*g;out[p*3+2]=img[q+2]*g}
    out.shift=[dx,dy];return out;
  }
  changed(old,img){            // Zahl deutlich veränderter Pixel, in Vielfachen einer Bauernfläche
    const roi=this.g.roi;let n=0;for(let i=0;i<roi.length;i+=2){const q=roi[i]*3;
      if(Math.abs(img[q]-old[q])+Math.abs(img[q+1]-old[q+1])+Math.abs(img[q+2]-old[q+2])>75)n++}
    return 2*n/this.g.pa;
  }
  hidden(old,img){             // große zusammenhängende Änderung = Hand oder Arm im Bild
    if(this.changed(old,img)<5)return null;
    const {w,h}=this,D=4,cw=Math.ceil(w/D),chh=Math.ceil(h/D),cnt=new Uint8Array(cw*chh),lab=new Int32Array(cw*chh);
    for(const p of this.g.roi){const q=p*3;if(Math.abs(img[q]-old[q])+Math.abs(img[q+1]-old[q+1])+Math.abs(img[q+2]-old[q+2])>60)cnt[((p/w|0)/D|0)*cw+(p%w/D|0)]++}
    const limit=2*this.g.ka/(D*D),mask=new Uint8Array(w*h);let id=0,hit=0;
    for(let s=0;s<cnt.length;s++){if(cnt[s]<7||lab[s])continue;id++;const st=[s],cells=[];lab[s]=id;
      while(st.length){const c=st.pop();cells.push(c);const x=c%cw,y=c/cw|0;
        for(const [a,b] of[[1,0],[-1,0],[0,1],[0,-1]]){const X=x+a,Y=y+b,k=Y*cw+X;if(X>=0&&Y>=0&&X<cw&&Y<chh&&cnt[k]>=7&&!lab[k]){lab[k]=id;st.push(k)}}}
      if(cells.length>limit){hit+=cells.length;for(const c of cells){const x=c%cw,y=c/cw|0;
        for(let j=-3;j<D+3;j++)for(let i=-3;i<D+3;i++){const X=x*D+i,Y=y*D+j;if(X>=0&&Y>=0&&X<w&&Y<h)mask[Y*w+X]=1}}}}
    return hit?{mask,share:hit*D*D/this.g.roi.length}:null;
  }
  push(img,forced){            // neues Bild nach einem Zug
    const k=this.steps.length,a=this.align(this.steps[k-1],img,k);
    this.steps.push({img:a});this.forced[k]=forced;this.decode(k);return this.result();
  }
  decode(k){
    const g=this.g,S=this.S,bg=this.bg,since=this.since,prev=this.steps[k-1],cur=this.steps[k],old=prev.img,img=cur.img,roi=g.roi,want=this.forced[k];
    const next=new Map(),C=3;for(let p=0;p<since.length;p++)if(since[p]!==65535&&since[p]>=k)since[p]=65535;
    // Kosten je Pixel vorab: "unverändert" sowie "zeigt jetzt Klasse x"
    const n=roi.length,E=[1,2,3,4].map(()=>new Float32Array(n));
    for(let i=0;i<n;i++){const p=roi[i]*3,pi=roi[i];let u=0;
      for(let c=0;c<3;c++){const d=img[p+c]-old[p+c];u-=d*d/(2*120)+.5*Math.log(120)}
      // e: wie deutlich müsste man den Wechsel sehen? Dunkel auf dunkel darf kaum gegen den Zug sprechen.
      for(const m of[3,4]){let l=0,e=0;for(let c=0;c<3;c++){const d=img[p+c]-S[m].m[c],v=S[m].v[c]+80,o=old[p+c]-S[m].m[c];l-=d*d/(2*v)+.5*Math.log(v);e+=o*o/(2*v)}
        E[m-1][i]=Math.max(-Math.min(C,NEG+e),Math.min(C,l-u))}
      let l=0,e=0;const gr=g.ground[pi];
      if(since[pi]<k)for(let c=0;c<3;c++){const d=img[p+c]-bg[p+c],o=old[p+c]-bg[p+c];l-=d*d/(2*200)+.5*Math.log(200);e+=o*o/400}
      else if(gr)for(let c=0;c<3;c++){const d=img[p+c]-S[gr].m[c],v=S[gr].v[c]*1.3+80,o=old[p+c]-S[gr].m[c];l-=d*d/(2*v)+.5*Math.log(v);e+=o*o/(2*v)}
      else l=u;
      E[0][i]=Math.max(-Math.min(C,NEG+e),Math.min(C,l-u));
    }
    const area=g.pa,hid=this.hidden(old,img);cur.hidden=hid&&hid.share;
    if(hid)for(let i=0;i<n;i++){const p=roi[i];if(hid.mask[p]){for(const e of E)e[i]=0;img[p*3]=old[p*3];img[p*3+1]=old[p*3+1];img[p*3+2]=old[p*3+2]}}
    for(const hyp of prev.beam){
      const ch=new ChessLib(hyp.fen),b0=boardOf(hyp.fen),L0=hyp.seen||this.render(g,b0);   // seen: zuletzt sichtbarer Stand je Pixel
      for(const m of ch.moves({verbose:true})){
        if(want&&m.san!==want)continue;
        const L1=this.render(g,boardOf(m.after));let s=0;
        for(let i=0;i<n;i++){const p=roi[i],l=L1[p];if(l!==L0[p])s+=l?(l&128?E[2][i]:E[3][i]):E[0][i]}
        s=s/area-(m.promotion&&m.promotion!=='q'?1:0);
        const score=hyp.score+(want?0:s),key=m.after,o=next.get(key);let seen;
        if(hid){seen=L1;for(let i=0;i<n;i++){const p=roi[i];if(hid.mask[p])seen[p]=L0[p]}}
        if(!o||o.score<score)next.set(key,{fen:m.after,score,seen,path:{san:m.san,from:m.from,to:m.to,own:s,prev:hyp.path}});
      }
    }
    cur.beam=[...next.values()].sort((a,b)=>b.score-a.score).slice(0,hid?60:BEAM);
    if(!cur.beam.length){cur.beam=prev.beam;cur.dead=true}
    const L=this.render(g,boardOf(cur.beam[0].fen));
    for(let i=0;i<n;i++){const p=roi[i];if(L[p]||since[p]<k||hid&&hid.mask[p])continue;const q=p*3;since[p]=k;for(let c=0;c<3;c++)bg[q+c]=img[q+c]}
  }
  setMove(ply,san){            // Korrektur: ab diesem Halbzug neu auswerten
    this.forced[ply]=san;for(let k=ply;k<this.steps.length;k++){this.steps[k].dead=false;this.decode(k)}return this.result();
  }
  rebase(fen){                 // Ausgangsstellung hat sich durch eine Korrektur davor geändert
    if(fen===this.fen0)return;const steps=this.steps,forced=this.forced;this.begin(steps[0].img,fen);
    for(let k=1;k<steps.length;k++){steps[k].dead=false;this.steps.push(steps[k]);this.forced[k]=undefined;this.decode(k)}
  }
  outline(fen){const L=this.render(this.g,boardOf(fen)),o=[],w=this.w;for(const p of this.g.roi)if(L[p]!==L[p+1]||L[p]!==L[p+w])o.push(p);return Int32Array.from(o)}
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
    return{moves,fen:last.beam[0].fen,alts,bad,shift:last.img.shift};
  }
}
Vision.sortCorners=sortCorners;Vision.solve=solve;Vision.boardOf=boardOf;Vision.START=START;
if(typeof module!=='undefined'&&module.exports)module.exports=Vision;else root.Vision=Vision;
})(typeof window!=='undefined'?window:globalThis);
