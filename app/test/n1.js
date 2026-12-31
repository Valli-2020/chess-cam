const V=require('../www/find.js'),fs=require('fs');
for(const n of['weit','normal','normal2','blitz']){const w=720,h=960,v=new V(w,h,{wide:n==='weit'}),img=v.prep(fs.readFileSync(`real/${n}_start_voll.rgba`)),t=Date.now(),r=v.find(img);
 if(!r){console.log(n,'nicht gefunden');continue}const i=v.calibrate(img,r.corners),l=k=>v.S[k].m.map(Math.round).join('/')+' ±'+v.S[k].v.map(x=>Math.sqrt(x)|0).join('/');
 console.log(n,'gefunden',r.ok,r.n,Date.now()-t,'ms',JSON.stringify(i),'\n  hell',l(1),'| dunkel',l(2),'| weiß',l(3),'| schwarz',l(4));
 const x=r.corners.map(c=>c[0]),y=r.corners.map(c=>c[1]);fs.writeFileSync(`real/${n}.json`,JSON.stringify({c:r.corners.map(p=>[p[0]/w,p[1]/h])}))}
