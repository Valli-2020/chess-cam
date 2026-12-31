const S=require('./semi.js'),fs=require('fs');const [,,name,game,sd,...ply]=process.argv;
const P=S.plate(name);S.setSeed(+sd);const pl=S.placer(P),ch=new S.Chess(),o=S.HARD,V=S.V;const a=S.camera(P,pl(V.boardOf(ch.fen())),{...o,shadows:1,shake:0,rot:0,zoom:0});P.v.calibrate(a,P.corners);P.v.begin(a);
const mv=S.GAMES[game].split(' ');mv.forEach((m,i)=>{const f0=ch.fen();ch.move(m);const raw=S.camera(P,pl(V.boardOf(ch.fen())),o),r=P.v.push(raw),x=r.moves[i];
 if(ply.includes(String(i+1))){const {w,h}=P,A=P.v.steps[i].img,B=P.v.steps[i+1].img,L0=P.v.render(P.v.g,V.boardOf(f0)),L1=P.v.render(P.v.g,V.boardOf(ch.fen())),D=Buffer.alloc(w*3*h*3);
  for(let y=0;y<h;y++)for(let X=0;X<w;X++){const p=y*w+X,e=(L,q)=>L[q]!==L[q+1]||L[q]!==L[q+w];for(let c=0;c<3;c++){D[(y*w*3+X)*3+c]=A[p*3+c];D[(y*w*3+X+w)*3+c]=B[p*3+c];D[(y*w*3+X+2*w)*3+c]=Math.max(0,Math.min(255,128+2*(B[p*3+c]-A[p*3+c])))}
   if(L0[p]!==L1[p]&&(e(L0,p)||e(L1,p)))for(const k of[0,1,2]){const q=(y*w*3+X+k*w)*3;D[q]=0;D[q+1]=255;D[q+2]=255}}
  fs.writeFileSync(`d_${i+1}.ppm`,Buffer.concat([Buffer.from(`P6 ${w*3} ${h} 255\n`),D]));
  const own=x.own,al=JSON.stringify(P.v.steps[i+1].img.info);const y=P.v.setMove(i+1,m).moves[i];console.log(i+1,m,'erkannt',x.san,own.toFixed(2),'wahr',y.own.toFixed(2),al)}
 else if(!x||x.san!==m)P.v.setMove(i+1,m)});
