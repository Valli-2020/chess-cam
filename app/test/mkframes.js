const S=require('./semi.js'),P2=require('./plate2.js'),fs=require('fs');const P=P2('normal',S),V=S.V;S.setSeed(77);const pl=S.placer(P),c=new S.Chess(),o={...S.HARD,noise:8};let n=0;const out=[];
const save=(b,name)=>{const im=S.camera(P,b?pl(b):pl(new Array(64).fill(null)),o),B=Buffer.alloc(P.w*P.h*3);B.set(im);fs.writeFileSync(`fr/${name}.ppm`,Buffer.concat([Buffer.from(`P6 ${P.w} ${P.h} 255\n`),B]))};
fs.mkdirSync('fr',{recursive:true});save(V.boardOf(c.fen()),'start');save(null,'leer');save(V.boardOf(c.fen()),'start2');
c.move('e4');save(V.boardOf(c.fen()),'1');const ill=V.boardOf(c.fen());ill[33]=ill[56];ill[56]=null;save(ill,'ill');save(V.boardOf(c.fen()),'zurueck');
let i=2;for(const m of 'e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 O-O Bg4 h3 Qd7 d3 O-O-O'.split(' ')){c.move(m);save(V.boardOf(c.fen()),String(i++))}
