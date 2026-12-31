importScripts('chess.js','vision.js','find.js');
let v=null,cand=null,E=[];                 // E: Abschnitte der Partie, je Kamerastellung einer
const count=e=>e.steps.length-1;
function where(ply){let o=0;for(let i=0;i<E.length;i++){const n=count(E[i]);if(ply<=o+n)return[i,ply-o];o+=n}throw new Error('Zug nicht gefunden')}
function chain(i){for(;i+1<E.length;i++)E[i+1].rebase(E[i].result().fen)}   // Korrektur in spätere Abschnitte übernehmen
function all(){let r,moves=[],bad=null;for(const e of E){r=e.result();if(r.bad!=null&&bad===null)bad=moves.length+r.bad;moves=moves.concat(r.moves)}return{...r,moves,bad}}
const T0={
  find(m){const f=new Vision(m.w,m.h,m.o),r=f.find(m.img,m.fen);return r&&r.ok?{corners:r.corners,n:r.n}:null},
  calibrate(m){cand=new Vision(m.w,m.h,m.o);const c=cand.refine(m.img,m.corners),i=cand.calibrate(m.img,c,m.fen);if(!i)throw new Error('Ecken passen nicht');
    return{info:i,corners:c,outline:cand.outline(m.fen),roi:cand.g.roi,area:cand.g.pa}},
  accept(m){v=cand;v.emptyImg=m.empty||undefined;return 1},
  outline(m){return v.outline(m.fen)},
  begin(m){const c=v.info.cost,L=v.render(v.g,Vision.boardOf(Vision.START)),S=v.classStats(v.g,L,m.img);
    let cost=0,n=0;for(let k=1;k<5;k++){n+=S[k].n;for(let q=0;q<3;q++)cost+=S[k].n*Math.log(S[k].v[q])/2}
    v.begin(m.img);E=[v];return{drift:cost/n-c}},
  resume(m){v.begin(m.img,E[E.length-1].result().fen);E.push(v);return all()},
  push(m){const e=E[E.length-1];if(m.again&&count(e)>0)e.drop(count(e));const o=e.push(m.img,undefined,m.expect).odd,r=all();r.odd=o;return r},
  fix(m){const[i,p]=where(m.ply);E[i].setMove(p,m.san);chain(i);return all()},
  drop(m){const[i,p]=where(m.ply);E[i].drop(p);chain(i);return all()}};
onmessage=e=>{const m=e.data;try{postMessage({id:m.id,ok:T0[m.t](m)})}catch(x){postMessage({id:m.id,err:String(x&&x.stack||x)})}};
