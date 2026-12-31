/* Halb-echter Test: Figuren und Felder stammen aus den echten Fotos, Züge werden daraus zusammengesetzt. */
const V=require((process.env.VD||__dirname+'/../www')+'/find.js'),{Chess}=require('../www/chess.js'),fs=require('fs');
let seed=1;const rnd=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/2**32},rn=()=>rnd()+rnd()+rnd()-1.5;
const HT={p:.95,r:1.15,n:1.25,b:1.4,q:1.55,k:1.8};
function plate(name){
  const [w,h]=name==='q1'?[480,640]:[640,480],v=new V(w,h),raw=fs.readFileSync(`real/${name}_640.rgba`),img=new Uint8Array(w*h*3);for(let i=0;i<w*h;i++)for(let c=0;c<3;c++)img[i*3+c]=raw[i*4+c];
  const pi=v.prep(raw),f=v.find(pi);v.calibrate(pi,f.corners);const g=v.g,b0=V.boardOf(V.START),L=v.render(g,b0);
  const dil=(m,r)=>{const s=new Set();for(const p of m)for(let j=-r;j<=r;j++)for(let i=-r;i<=r;i++){const x=p%w+i,y=(p/w|0)+j;if(i*i+j*j<=r*r&&x>=0&&y>=0&&x<w&&y<h)s.add(y*w+x)}return s};
  const at=(x,y,o,k,src=img)=>{x=Math.max(0,Math.min(w-1.01,x));y=Math.max(0,Math.min(h-1.01,y));const X=x|0,Y=y|0,a=x-X,b=y-Y,p=(Y*w+X)*3;for(let c=0;c<3;c++)o[k+c]=(src[p+c]*(1-a)+src[p+3+c]*a)*(1-b)+(src[p+w*3+c]*(1-a)+src[p+w*3+3+c]*a)*b};
  // leeres Brett: Felder der Reihen 3-6 auf die Randreihen kopieren, Rand auffüllen
  const bg=Uint8Array.from(img),hole=new Uint8Array(w*h);for(let s=0;s<64;s++)if(b0[s])for(const p of dil(g.masks[b0[s].toLowerCase()][s],7))hole[p]=1;
  const inv=(()=>{const P=[[0,0],[8,0],[8,8],[0,8]],Q=P.map(p=>g.P(p[0],p[1],0)),A=[],B=[];Q.forEach(([x,y],i)=>{const[a,b]=P[i];A.push([x,y,1,0,0,0,-a*x,-a*y]);B.push(a);A.push([0,0,0,x,y,1,-b*x,-b*y]);B.push(b)});const H=V.solve(A,B);return(x,y)=>{const d=H[6]*x+H[7]*y+1;return[(H[0]*x+H[1]*y+H[2])/d,(H[3]*x+H[4]*y+H[5])/d]}})();
  for(let p=0;p<w*h;p++)if(g.ground[p]){const [X,Y]=inv(p%w,p/w|0);const y2=Y<2?Y+2:Y>=6?Y-2:Y;if(y2!==Y){const q=g.P(X,y2,0);at(q[0],q[1],bg,p*3);hole[p]=0}else if(hole[p]&&Y>=2&&Y<6){const y3=Y<4?Y+2:Y-2,q=g.P(X,y3,0);at(q[0],q[1],bg,p*3);hole[p]=0}}
  for(let it=0;it<60;it++){const fill=[];for(let p=w+1;p<w*h-w-1;p++)if(hole[p]===1){let n=0,s=[0,0,0];for(const d of[-1,1,-w,w])if(!hole[p+d]){n++;for(let c=0;c<3;c++)s[c]+=bg[(p+d)*3+c]}if(n)fill.push([p,s.map(x=>x/n)])}for(const[p,s]of fill){for(let c=0;c<3;c++)bg[p*3+c]=s[c]+rn()*4;hole[p]=0}}
  // beste (am wenigsten verdeckte) Vorlage je Figurentyp
  const spr={};for(let s=0;s<64;s++){const c=b0[s];if(!c)continue;const m=g.masks[c.toLowerCase()][s];let vis=0;for(const p of m)if((L[p]&127)===s+1)vis++;const share=vis/m.length;(spr[c]=spr[c]||[]).push({s,share})}
  for(const c in spr){spr[c].sort((a,b)=>b.share-a.share);spr[c]=spr[c].filter(x=>x.share>Math.min(.97,spr[c][0].share-.06))}
  const frame=(s,t,ox=0,oy=0)=>{const x=s%8+.5+ox,y=(s>>3)+.5+oy,b=g.P(x,y,0),T=g.P(x,y,HT[t]*g.hs),u=g.P(x+.3,y,0),v2=g.P(x,y+.3,0),R=(Math.hypot(u[0]-b[0],u[1]-b[1])+Math.hypot(v2[0]-b[0],v2[1]-b[1]))/2;let d=[T[0]-b[0],T[1]-b[1]],l=Math.hypot(...d);const n=l>1?[-d[1]/l*R,d[0]/l*R]:[R,0];return{b,d,n}};
  const order=g.order;
  function draw(b,off,pick){const o=Uint8Array.from(bg);
    for(const s of order){const c=b[s];if(!c)continue;const t=c.toLowerCase(),F=frame(s,t,...off[s]),lf=Math.hypot(...F.d),df=q=>{const S=frame(q.s,t),l=Math.hypot(...S.d);return Math.hypot(S.d[0]-F.d[0],S.d[1]-F.d[1])},src=[...spr[c]].sort((a,b)=>df(a)-df(b))[Math.min(spr[c].length-1,pick[s]%2)].s,S=frame(src,t);
      {const rl=Math.hypot(...F.n)*1.3;if(lf<rl||Math.hypot(...S.d)<rl){const k=Math.hypot(...F.n)/Math.hypot(...S.n),q=Math.hypot(...S.n);S.n=[q,0];S.d=[0,-q];F.n=[q*k,0];F.d=[0,-q*k]}}
      // weicher Kontaktschatten
      const rr=Math.hypot(...F.n)*1.5;for(let y=Math.floor(F.b[1]-rr);y<F.b[1]+rr;y++)for(let x=Math.floor(F.b[0]-rr);x<F.b[0]+rr;x++){const e=Math.hypot(x-F.b[0]-rr*.2,y-F.b[1]-rr*.15)/rr;if(e<1&&x>=0&&y>=0&&x<w&&y<h){const q=(y*w+x)*3,k=1-.3*(1-e);for(let c=0;c<3;c++)o[q+c]*=k}}
      const m=g.masks[t][src],keep=dil(m,2),own=p=>(L[p]&127)===src+1||L[p]===0,D=F.n[0]*F.d[1]-F.n[1]*F.d[0];if(Math.abs(D)<1)continue;
      const X=[F.b[0],F.b[0]+F.d[0],F.b[0]+2*F.n[0],F.b[0]-2*F.n[0],F.b[0]-2*F.d[0]],Y=[F.b[1],F.b[1]+F.d[1],F.b[1]+2*F.n[1],F.b[1]-2*F.n[1],F.b[1]-2*F.d[1]],x0=Math.min(...X)-rr,x1=Math.max(...X)+rr,y0=Math.min(...Y)-rr,y1=Math.max(...Y)+rr,tmp=[0,0,0];
      for(let y=Math.max(0,y0|0);y<Math.min(h,y1);y++)for(let x=Math.max(0,x0|0);x<Math.min(w,x1);x++){const ex=x-F.b[0],ey=y-F.b[1],a=(ex*F.d[1]-ey*F.d[0])/D,e=(F.n[0]*ey-F.n[1]*ex)/D,sx=S.b[0]+a*S.n[0]+e*S.d[0],sy=S.b[1]+a*S.n[1]+e*S.d[1],p=Math.round(sy)*w+Math.round(sx);if(keep.has(p)&&own(p)){at(sx,sy,tmp,0);const q=(y*w+x)*3;o[q]=tmp[0];o[q+1]=tmp[1];o[q+2]=tmp[2]}}}
    return o}
  return{w,h,v,g,draw,at,corners:f.corners};
}
function camera(P,im,o){            // Beleuchtung, Schatten, Farbstich, Wackeln, Rauschen
  const {w,h}=P,out=new Uint8ClampedArray(w*h*4),a=o.rot*rn()*Math.PI/180,z=1+o.zoom*rn(),dx=o.shake*rn(),dy=o.shake*rn(),g=1+o.light*rn(),wb=[1+o.wb*rn(),1,1+o.wb*rn()],t=[0,0,0];
  const sh=[];for(let i=0;i<o.shadows;i++)sh.push({x:rnd()*w,y:rnd()*h,a:rnd()*7,k:.7+.2*rnd(),s:4+rnd()*25,wd:30+rnd()*90});
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const X=x-w/2,Y=y-h/2;P.at(w/2+(X*Math.cos(a)-Y*Math.sin(a))*z+dx,h/2+(X*Math.sin(a)+Y*Math.cos(a))*z+dy,t,0,im);let k=g;
    for(const s of sh){const d=(x-s.x)*Math.cos(s.a)+(y-s.y)*Math.sin(s.a),e=Math.abs(d)-s.wd;k*=1-(1-s.k)/(1+Math.exp(e/s.s*4))}
    const n=(rnd()+rnd()-1)*o.noise;for(let c=0;c<3;c++)out[(y*w+x)*4+c]=t[c]*k*wb[c]+n}
  return P.v.prep(out)}
const GAMES={opera:'e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#',
 kurz:'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3 Na5 Bc2 c5 d4 Qc7 Nbd2 cxd4 cxd4 Nc6 Nb3 a5 Be3 a4 Nbd2 Bd7 Rc1 Rfc8 Bb1 Qb7'};
function randGame(sd,n){let q=sd*7919+13;const R=()=>{q=(q*1664525+1013904223)>>>0;return q/2**32};const c=new Chess(),o=[];while(o.length<n&&!c.isGameOver()){const m=c.moves({verbose:true}),cs=m.filter(x=>/k|q/.test(x.flags)),cp=m.filter(x=>x.captured);let x=cs.length&&R()<.8?cs[0]:cp.length&&R()<.3?cp[R()*cp.length|0]:m[R()*m.length|0];if(x.promotion&&x.promotion!=='q')continue;c.move(x.san);o.push(x.san)}return o.join(' ')}
const HARD={rot:.3,zoom:.005,shake:4,light:.15,wb:.06,noise:14,shadows:+(process.env.SH??1),jit:.16};
function placer(P){const off={},pick={},flip={};let prev=new Array(64).fill(null);return b=>{for(let s=0;s<64;s++)if(b[s]!==prev[s]){off[s]=[rn()*HARD.jit,rn()*HARD.jit];pick[s]=rnd()*8|0;flip[s]=rnd()<.5}prev=b.slice();return P.draw(b,off,pick,flip)}}
module.exports={randGame,plate,camera,placer,GAMES,HARD,V,Chess,setSeed:s=>seed=s,rnd,rn};
if(process.env.ILL){           // illegale Züge und Fehlalarme
  const plate2=require('./plate2.js'),mk=n=>plate2(n,{rnd,rn});let fa=0,nl=0,hit=0,ni=0,near=[],none=0,nn=0;
  for(const name of(process.env.ILL==='1'?['normal','weit']:['blitz','normal']))for(const sd of(process.env.SEEDS||'51,52').split(',').map(Number)){const P=mk(name);seed=sd;const pl=placer(P),ch=new Chess(),o=HARD,a=camera(P,pl(V.boardOf(ch.fen())),{...o,shadows:1,shake:0,rot:0,zoom:0});P.v.calibrate(a,P.corners);P.v.begin(a,undefined,process.env.LEER?P.empty:undefined);
    let i=0;for(const m of randGame(sd,36).split(' ')){i++;
      if(i%2===0){                // vorher regelwidrig ziehen
        const b=V.boardOf(ch.fen()),mv=ch.moves({verbose:true}),ok=new Set(mv.map(x=>x.from+x.to)),nm=s=>'abcdefgh'[s%8]+((s>>3)+1),wt=ch.turn()==='w',other=i%12===0;let f,t,g=0;
        do{f=rnd()*64|0;t=rnd()*64|0;g++}while(g<9999&&(!b[f]||(b[f]!==b[f].toLowerCase())!==(other?!wt:wt)||b[t]&&(b[t]!==b[t].toLowerCase())===(b[f]!==b[f].toLowerCase())||t===f||ok.has(nm(f)+nm(t))||b[f].toLowerCase()==='p'&&(t<8||t>55)));
        const c=b.slice();if(i%10===0){}else{c[t]=c[f];c[f]=null}const r=P.v.push(camera(P,pl(c),o)),q=r.odd||{};
        if(i%10===0){nn++;if(q.kind==='none')none++;else near.push(`leer> best ${(q.best||0).toFixed(2)} tot ${(q.tot||0).toFixed(2)} ${q.kind}/${r.moves[r.moves.length-1].san}${r.moves[r.moves.length-1].sure?'!':''}`)}
        else{ni++;if(q.kind==='illegal'&&q.from===nm(f)&&q.to===nm(t))hit++;else near.push(`${b[f]}${nm(f)}${nm(t)}>${q.kind}:${q.from||''}${q.to||''} ${(q.score||0).toFixed(1)}/${(q.add||0).toFixed(1)} legal ${(q.best||0).toFixed(1)} ${r.moves[r.moves.length-1].san}${r.moves[r.moves.length-1].sure?'!':''}`)}
        P.v.drop(P.v.steps.length-1)}
      ch.move(m);const r=P.v.push(camera(P,pl(V.boardOf(ch.fen())),o));nl++;const x=r.moves[i-1];(globalThis.lo=globalThis.lo||[]).push([r.odd?r.odd.best:9,r.odd?r.odd.tot:9,m,x&&x.san,x&&x.own]);if(r.odd&&r.odd.kind){let r2={};P.v.drop(i);r2=P.v.push(camera(P,pl(V.boardOf(ch.fen())),o));const two=r2.odd&&r2.odd.kind===r.odd.kind&&r2.odd.from===r.odd.from&&r2.odd.to===r.odd.to;if(two)fa++;near.push(`${two?'FEHLALARM':'einmal'} ${m}>${JSON.stringify(r.odd)} erkannt ${x.san} ${x.own}`)}if(!x||x.san!==m)P.v.setMove(i,m)}}
  console.log(`illegal erkannt ${hit}/${ni}, kein Zug erkannt ${none}/${nn}, Fehlalarme ${fa}/${nl}`);console.log(near.join('\n'))
}else if(require.main===module){
  const plate2=require('./plate2.js'),mk=n=>plate2(n,{rnd,rn});
  const on=(process.env.ONLY||'').split(' ');for(const name of['normal','normal2','weit','blitz'])for(const game of(process.env.ZUF?['zufall']:['opera','kurz']))if(!process.env.ONLY||on[0]===name&&on[1]===game)for(const sd of(process.env.SEEDS||'11,12').split(',').map(Number)){
    const P=mk(name);seed=sd;const pl=placer(P),ch=new Chess(),o=HARD,a=camera(P,pl(V.boardOf(ch.fen())),{...o,shadows:1,shake:0,rot:0,zoom:0}),t0=Date.now();
    P.v.calibrate(a,P.corners);P.v.begin(a,undefined,process.env.LEER?P.empty:undefined);const mv=(game==='zufall'?randGame(sd,44):GAMES[game]).split(' '),err=[];let unsure=0,wrong=0,r;
    mv.forEach((m,i)=>{ch.move(m);r=P.v.push(camera(P,pl(V.boardOf(ch.fen())),o));const x=r.moves[i];if(!x||x.san!==m||!x.sure){if(x&&x.san===m)unsure++;else{err.push(`${i+1}:${m}>${x&&x.san}${x&&x.sure?'!':''}`);if(x&&x.sure)wrong++}P.v.setMove(i+1,m)}});
    console.log(name,game,sd,`richtig ${mv.length-err.length}/${mv.length} unsicher ${unsure} falsch-sicher ${wrong} ms ${(Date.now()-t0)/mv.length|0}`,err.join(' '))}
}
