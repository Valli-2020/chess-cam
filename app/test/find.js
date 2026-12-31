const V=require('../www/find.js'),fs=require('fs');
for(const L of [960,640])for(const [n,W,Hh,c] of [['q1',1659,2212,[[447,527],[1427,583],[1470,1573],[380,1555]]],['q2',2212,1659,[[343,1128],[1725,1190],[1598,343],[672,350]]]]){
  const s=L/2212,w=Math.round(W*s),h=Math.round(Hh*s),v=new V(w,h),img=v.prep(fs.readFileSync(`real/${n}_${L}.rgba`)),t=Date.now(),r=v.find(img),dt=Date.now()-t;
  if(!r){console.log(n,L,'nichts',dt);continue}
  const e=c.map(p=>Math.min(...r.corners.map(q=>Math.hypot(q[0]/s-p[0],q[1]/s-p[1])))|0);console.log(n,L,'n',r.n,r.ok,'Abstand zu Handecken',e,'ms',dt,'elev',v.calibrate(img,r.corners).elev|0);
  const rough=c.map((p,i)=>[p[0]*s+[4,-5,3,-4][i],p[1]*s+[-3,4,5,-4][i]]),f=v.refine(img,rough);console.log('  eingerastet',f===rough?'nein':f.map(q=>Math.min(...r.corners.map(p=>Math.hypot(q[0]-p[0],q[1]-p[1]))).toFixed(1)));
}
