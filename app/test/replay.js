/* Spielt ein Log mit den echten Bildern nach: node replay.js <ordner> [wahre Züge] */
const V=require((process.env.VD||__dirname+'/../www')+'/find.js'),fs=require('fs'),{execSync}=require('child_process');
const dir=process.argv[2],log=fs.readFileSync(dir+'/log.jsonl','utf8').trim().split('\n').map(JSON.parse),st=log.filter(l=>l.e==='setup').pop(),k=log.filter(l=>l.e==='kamera').pop();
const w=st.w,h=st.h,q=k.view,o={z:q.z,px:(.5-(q.cx-.5/q.z))*q.z*w,py:(.5-(q.cy-.5/q.z))*q.z*h,wide:st.lens>0};
const rd=n=>{const r=execSync(`python3 -c "
from PIL import Image;import sys
sys.stdout.buffer.write(Image.open('${dir}/${n}').convert('RGB').tobytes())"`,{maxBuffer:1e8});return Uint8ClampedArray.from(r)};
const v=new V(w,h,o),c=k.corners.map(p=>[((p[0]-q.cx)*q.z+.5)*w,((p[1]-q.cy)*q.z+.5)*h]);
const truth=process.argv[3]?process.argv[3].split(' '):null,a=rd('000.jpg');
v.calibrate(a,c);console.log('Kalibrierung',JSON.stringify(v.info));v.begin(a,undefined,fs.existsSync(dir+'/leer.jpg')?rd('leer.jpg'):undefined);console.log('Ablage',v.steps[0].beam[0].off.join(''));
const N=log.filter(l=>l.e==='zug').reduce((m,l)=>Math.max(m,l.ply),0);let ok=0;
for(let i=1;i<=N;i++){const im=rd(String(i).padStart(3,'0')+'.jpg'),t=Date.now(),r=v.push(im),ms=Date.now()-t,x=r.moves[i-1],T=truth&&truth[i-1];if(!truth||x.san===T)ok++;else v.setMove(i,T);
 console.log(i,x.san,T&&x.san!==T?'FALSCH statt '+T:'',x.sure?'sicher':'UNSICHER','m',x.margin.toFixed(2),'own',x.own.toFixed(2),'odd',r.odd&&r.odd.kind,'ms',ms,JSON.stringify(r.dbg.img),r.dbg.top.filter((a,j,b)=>b.findIndex(z=>z[0]===a[0])===j).slice(0,4).map(z=>z.join(':')).join(' '))}
console.log('richtig',ok+'/'+N);
module.exports={v};
