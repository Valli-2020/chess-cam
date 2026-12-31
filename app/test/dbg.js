const S=require('./semi.js'),P2=require('./plate2.js'),fs=require('fs');const [,,name,game,sd,ply]=process.argv;const P=P2(name,S),V=S.V;S.setSeed(+sd);
const pl=S.placer(P),ch=new S.Chess(),o=S.HARD,a=S.camera(P,pl(V.boardOf(ch.fen())),{...o,shadows:1,shake:0,rot:0,zoom:0});P.v.calibrate(a,P.corners);P.v.begin(a,undefined,process.env.LEER?P.empty:undefined);
const mv=S.GAMES[game].split(' ');for(let i=0;i<+ply;i++){const m=mv[i],f0=ch.fen();ch.move(m);const raw=S.camera(P,pl(V.boardOf(ch.fen())),o);
 if(i+1<+ply){const r=P.v.push(raw);if(!r.moves[i]||r.moves[i].san!==m)P.v.setMove(i+1,m);continue}
 const log=[],f=P.v.fine;P.v.fine=function(c,...x){const q=c.s;f.call(this,c,...x);log.push([c.m.san,q.toFixed(2),c.s.toFixed(2),c.off.filter(Boolean).length])};
 const r=P.v.push(raw);console.log('gewählt',r.moves[i].san,JSON.stringify(P.v.steps[i+1].img.info),P.v.steps[i+1].hidden);console.log(log.sort((a,b)=>b[2]-a[2]).slice(0,7).map(x=>x.join(' ')).join(' | '));console.log('wahr',log.find(x=>x[0]===m)||'nicht in Stufe 2');
 console.log('Endstand',P.v.steps[i+1].beam.slice(0,4).map(h=>h.path.san+' '+h.score.toFixed(2)).join(' | '));
 const {w,h}=P,A=P.v.steps[i].img,B=P.v.steps[i+1].img,L0=P.v.render(P.v.g,V.boardOf(f0)),L1=P.v.render(P.v.g,V.boardOf(ch.fen())),D=Buffer.alloc(w*9*h),e=(L,q)=>L[q]!==L[q+1]||L[q]!==L[q+w];
 for(let y=0;y<h;y++)for(let X=0;X<w;X++){const p=y*w+X;for(let c=0;c<3;c++){D[(y*w*3+X)*3+c]=A[p*3+c];D[(y*w*3+X+w)*3+c]=B[p*3+c];D[(y*w*3+X+2*w)*3+c]=Math.max(0,Math.min(255,128+2*(B[p*3+c]-A[p*3+c])))}if(L0[p]!==L1[p]&&(e(L0,p)||e(L1,p)))for(const k of[0,1,2]){const q=(y*w*3+X+k*w)*3;D[q]=0;D[q+1]=255;D[q+2]=255}}
 fs.writeFileSync('d_x.ppm',Buffer.concat([Buffer.from(`P6 ${w*3} ${h} 255\n`),D]))}
