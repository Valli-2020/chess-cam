const V=require('../www/find.js'),fs=require('fs');
for(const [n,w,h] of [['q1',720,960],['q2',960,720]]){const v=new V(w,h),img=v.prep(fs.readFileSync(`real/${n}_960.rgba`)),r=v.find(img),i=v.calibrate(img,r.corners);console.log(n,JSON.stringify(i));
 const cs=V.sortCorners(r.corners),b=V.boardOf(V.START);
 for(const f of[.55,.65,.7,.75,.8,.9,1.05,1.3]){let row=f+': ';for(const hs of[.9,1.1,1.3]){const geo=v.geometry(cs,i.rot,f,hs),g=v.build(geo),L=v.render(g,b),S=v.classStats(g,L,img);let c=0,m=0;for(let k=1;k<5;k++){m+=S[k].n;for(let q=0;q<3;q++)c+=S[k].n*Math.log(S[k].v[q])/2}row+=` hs${hs} ${(c/m).toFixed(3)}+${geo.skew.toFixed(3)}`}console.log(row)}}
