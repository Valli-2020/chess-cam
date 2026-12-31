const V=require('../www/find.js'),fs=require('fs');
for(const [n,w,h] of [['q1',720,960],['q2',960,720]]){const v=new V(w,h),img=v.prep(fs.readFileSync(`real/${n}_960.rgba`)),r=v.find(img);v.calibrate(img,r.corners);const o=Buffer.from(img);
 for(const p of v.outline(V.START)){o[p*3]=0;o[p*3+1]=255;o[p*3+2]=255}
 for(let i=0;i<=8;i++)for(let t=0;t<=8;t+=.01)for(const[x,y]of[[i,t],[t,i]]){const q=v.g.P(x,y,0),p=(Math.round(q[1])*w+Math.round(q[0]))*3;o[p]=255;o[p+1]=210;o[p+2]=0}
 fs.writeFileSync(`real/${n}.ppm`,Buffer.concat([Buffer.from(`P6 ${w} ${h} 255\n`),o]))}
