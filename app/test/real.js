const V=require('../www/vision.js'),fs=require('fs');
for(const [n,w,h,W,c] of [['p1',480,640,1659,[[447,527],[1427,583],[1470,1573],[380,1555]]],['p2',640,480,2212,[[343,1128],[1725,1190],[1598,343],[672,350]]]]){
  const s=w/W,v=new V(w,h),img=v.prep(fs.readFileSync(`real/${n}.rgba`));
  console.time(n);console.log(n,v.calibrate(img,c.map(p=>p.map(x=>x*s))));console.timeEnd(n);
  console.log(v.S.map(k=>k.n+':'+k.m.map(Math.round)+' sd '+k.v.map(x=>Math.round(Math.sqrt(x)))).join(' | '));
  const L=v.render(v.g,V.boardOf(V.START)),o=Buffer.alloc(w*h*3);
  for(let i=0;i<w*h;i++){const l=L[i],e=(i%w<w-1&&L[i+1]!==l)||(i+w<w*h&&L[i+w]!==l);for(let k=0;k<3;k++)o[i*3+k]=e?[0,255,255][k]:img[i*3+k]}
  fs.writeFileSync(`real/${n}.ppm`,Buffer.concat([Buffer.from(`P6 ${w} ${h} 255\n`),o]));
}
