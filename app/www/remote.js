/* Kamera-Fernsteuerung auf dem zweiten Gerät: Livebild, Zoom, Ecken, Helligkeit, Fokus.
   Alle Ecken- und Ansichtskoordinaten beziehen sich auf das ganze Kamerabild bei 1× (0..1). */
function Remote(opts){
  const el=document.createElement('div');el.className='rm';el.hidden=true;
  el.innerHTML=`<header><b></b><button data-a="close" aria-label="Schließen">✕</button></header>
  <div class="rm-stage"><canvas></canvas><p class="rm-wait">Warte auf das Kamerabild …</p></div>
  <div class="rm-pan"><div class="rm-zoom" role="group" aria-label="Zoom"></div>
  <p class="rm-txt" aria-live="polite"></p>
  <div class="rm-btns"></div>
  <div class="rm-set"><label data-k="ev">Helligkeit<input type="range" aria-label="Helligkeit"></label><label data-k="fd">Fokus<input type="range" aria-label="Fokus"><button data-a="af">Auto</button></label><button data-a="lens">Objektiv wechseln</button></div></div>`;
  document.body.append(el);
  const q=s=>el.querySelector(s),cv=q('canvas'),x=cv.getContext('2d'),dpr=Math.min(3,devicePixelRatio||1);
  let st=null,cam=null,bmp=null,fv=null,asp=.75,lv=null,corners=null,drag=null,loop=0,seq=0,hold=0;
  const ptr=new Map();
  const V=()=>lv||fv||{z:1,cx:.5,cy:.5};
  const toPx=(p,v=V())=>[((p[0]-v.cx)*v.z+.5)*cv.width,((p[1]-v.cy)*v.z+.5)*cv.height];
  const toFull=(X,Y,v=V())=>[(X/cv.width-.5)/v.z+v.cx,(Y/cv.height-.5)/v.z+v.cy];
  const editable=()=>cam&&cam.mode==='align';
  function clampV(v){const zm=cam&&cam.zmin||1;v.z=Math.max(zm,Math.min(4,v.z));const m=.5/Math.min(1,v.z<1?zm:1),r=.5/v.z;for(const k of['cx','cy'])v[k]=Math.max(.5-m+r,Math.min(.5+m-r,v[k]));return v}
  let zt=0,zp=0;function sendView(end){const f=()=>{zt=Date.now();opts.send({t:'zoom',...lv})};clearTimeout(zp);if(end||Date.now()-zt>140)f();else zp=setTimeout(f,140);hold=Date.now()}
  function draw(){
    if(el.hidden)return;const W=cv.width,H=cv.height;x.fillStyle='#000';x.fillRect(0,0,W,H);
    if(bmp&&fv){const a=toPx([fv.cx-.5/fv.z,fv.cy-.5/fv.z]),b=toPx([fv.cx+.5/fv.z,fv.cy+.5/fv.z]);x.imageSmoothingQuality='high';x.drawImage(bmp,a[0],a[1],b[0]-a[0],b[1]-a[1])}
    if(!editable()||!corners)return;
    const P=corners.map(p=>toPx(p));x.strokeStyle='#ffd23f';x.lineWidth=1.2*dpr;
    const g=new Vision(W,H).geometry(Vision.sortCorners(P),0,.8,1);
    if(g)for(let i=0;i<=8;i++)for(const [a,b] of[[g.P(i,0,0),g.P(i,8,0)],[g.P(0,i,0),g.P(8,i,0)]]){x.beginPath();x.moveTo(...a);x.lineTo(...b);x.stroke()}
    for(const p of P){x.beginPath();x.arc(p[0],p[1],11*dpr,0,7);x.fillStyle='#0008';x.fill();x.lineWidth=3*dpr;x.stroke()}
    if(drag!=null&&bmp){const p=P[drag],R=62*dpr,cx=p[0]<W/2?W-R-8*dpr:R+8*dpr,cy=R+8*dpr,k=3;x.save();x.beginPath();x.arc(cx,cy,R,0,7);x.clip();x.fillStyle='#000';x.fillRect(cx-R,cy-R,2*R,2*R);
      const a=toPx([fv.cx-.5/fv.z,fv.cy-.5/fv.z]),b=toPx([fv.cx+.5/fv.z,fv.cy+.5/fv.z]);x.drawImage(bmp,cx+(a[0]-p[0])*k,cy+(a[1]-p[1])*k,(b[0]-a[0])*k,(b[1]-a[1])*k);x.restore();
      x.lineWidth=2.5*dpr;x.beginPath();x.arc(cx,cy,R,0,7);x.stroke();x.lineWidth=1.3*dpr;const c=14*dpr;x.beginPath();x.moveTo(cx-c,cy);x.lineTo(cx+c,cy);x.moveTo(cx,cy-c);x.lineTo(cx,cy+c);x.stroke()}
  }
  function size(){const s=q('.rm-stage').getBoundingClientRect();if(!s.width)return;const k=Math.min(s.width,s.height*asp);cv.style.width=k+'px';cv.style.height=k/asp+'px';cv.width=Math.round(k*dpr);cv.height=Math.round(k/asp*dpr);draw()}
  addEventListener('resize',size);new ResizeObserver(size).observe(q('.rm-stage'));
  async function run(id){
    let beat=0;
    while(id===loop&&!el.hidden){
      if(Date.now()-beat>1500){beat=Date.now();opts.send({t:'view'})}
      try{const r=await fetch('/api/frame?role=clock&k='+encodeURIComponent(opts.key)+'&n='+seq);
        if(r.status===200){seq=+r.headers.get('X-Seq');const v=r.headers.get('X-View').split(',').map(Number),b=await createImageBitmap(await r.blob());bmp&&bmp.close&&bmp.close();bmp=b;fv={z:v[0],cx:v[1],cy:v[2]};
          if(Math.abs(b.width/b.height-asp)>.01){asp=b.width/b.height;size()}q('.rm-wait').hidden=true;
          if(lv&&!ptr.size&&Date.now()-hold>900)lv=null;draw()}
        else if(r.status!==204)await new Promise(r=>setTimeout(r,700))}
      catch(e){await new Promise(r=>setTimeout(r,700))}
    }
  }
  const pos=e=>{const r=cv.getBoundingClientRect();return[(e.clientX-r.left)*cv.width/r.width,(e.clientY-r.top)*cv.height/r.height]};
  let g0=null;
  cv.addEventListener('pointerdown',e=>{if(!editable()&&!(cam&&cam.mode==='check'))return;e.preventDefault();try{cv.setPointerCapture(e.pointerId)}catch(x){}const p=pos(e);ptr.set(e.pointerId,p);drag=null;
    if(ptr.size===1&&editable()&&corners){let b=-1,bd=34*dpr;corners.forEach((c,i)=>{const a=toPx(c),d=Math.hypot(a[0]-p[0],a[1]-p[1]);if(d<bd){bd=d;b=i}});if(b>=0){drag=b;const a=toPx(corners[b]);g0={off:[a[0]-p[0],a[1]-p[1]]};draw();return}}
    g0={v:{...V()},p:[...ptr.values()].map(a=>a.slice())}});
  cv.addEventListener('pointermove',e=>{if(!ptr.has(e.pointerId))return;const p=pos(e);ptr.set(e.pointerId,p);
    if(drag!=null){corners[drag]=toFull(p[0]+g0.off[0],p[1]+g0.off[1]);draw();return}
    if(!g0||!g0.v)return;const N=[...ptr.values()],v=g0.v;
    if(N.length>=2&&g0.p.length>=2){const d=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]),m=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2],z=v.z*d(N[0],N[1])/Math.max(1,d(g0.p[0],g0.p[1])),a=toFull(...m(g0.p[0],g0.p[1]),v),c=m(N[0],N[1]);
      const t=clampV({z,cx:v.cx,cy:v.cy});lv=clampV({z:t.z,cx:a[0]-(c[0]/cv.width-.5)/t.z,cy:a[1]-(c[1]/cv.height-.5)/t.z})}
    else{const dx=(p[0]-g0.p[0][0])/cv.width/v.z,dy=(p[1]-g0.p[0][1])/cv.height/v.z;if(!g0.go&&Math.hypot(p[0]-g0.p[0][0],p[1]-g0.p[0][1])<8*dpr)return;g0.go=true;lv=clampV({z:v.z,cx:v.cx-dx,cy:v.cy-dy})}
    g0.moved=true;sendView();draw();chips()});
  cv.addEventListener('wheel',e=>{if(!cam||cam.mode!=='align'&&cam.mode!=='check')return;e.preventDefault();const p=pos(e),v=V(),a=toFull(p[0],p[1],v),t=clampV({z:v.z*Math.exp(-e.deltaY*.0015),cx:v.cx,cy:v.cy});
    lv=clampV({z:t.z,cx:a[0]-(p[0]/cv.width-.5)/t.z,cy:a[1]-(p[1]/cv.height-.5)/t.z});sendView();draw();chips()},{passive:false});
  const up=e=>{if(!ptr.delete(e.pointerId))return;if(drag!=null){drag=null;opts.send({t:'corners',c:corners});draw()}else if(g0&&g0.moved)sendView(true);
    g0=ptr.size?{v:{...V()},p:[...ptr.values()].map(a=>a.slice())}:null};
  cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',up);
  function chips(){const box=q('.rm-zoom'),zm=cam&&cam.zmin||1,L=(zm<1?[zm]:[]).concat([1,1.5,2,3]),z=V().z,key=L.join();box.hidden=!cam||cam.mode!=='align'&&cam.mode!=='check';
    if(box.dataset.k!==key){box.dataset.k=key;box.innerHTML=L.map(v=>`<button data-z="${v}">${String(Math.round(v*10)/10).replace('.',',')}×</button>`).join('')+'<span></span>'}
    box.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',Math.abs(b.dataset.z-z)<.04));box.querySelector('span').textContent=z.toFixed(1).replace('.',',')+'×'}
  let btnKey='';
  function ui(){
    if(el.hidden)return;let t='Kamera',m='',c='',B=[];const M=cam&&cam.mode,game=st&&st.on&&!st.result;
    if(!cam||opts.peers()<1)m='Keine Verbindung zum Kamera-Handy. Ist die App dort offen?';
    else if(M==='err'){m=cam.err;c='warn'}
    else if(M==='start')m='Die Kamera startet …';
    else if(M==='busy')m='Rechne …';
    else if(M==='align'){t='Kamera ausrichten';const s=cam.auto==='search';
      m=cam.err||(s&&!cam.corners?'Suche das Brett … Es muss ganz im Bild sein, '+(game?'mit den Figuren wie im Spiel.':'mit den Figuren in Grundstellung.'):'Zieh die gelben Punkte auf die Ecken der 64 Felder, nicht auf den Holzrand. Mit zwei Fingern oder dem Mausrad zoomst du.');c=cam.err?'warn':'';
      if(cam.corners)B.push(['apply','Übernehmen',1]);if(!s)B.push(['find','Brett suchen']);else if(!cam.corners)B.push(['hand','Ecken selbst setzen'])}
    else if(M==='check'){t='Passen die blauen Umrisse?';const i=cam.info,e=Math.round(i.elev);
      if(!i.ok){m=game?'Das passt nicht zur Stellung im Spiel. Prüf die Figuren oder die Ecken.':'Das sieht nicht nach Grundstellung aus.';c='warn'}
      else{m='Blickwinkel '+e+'°'+(e<35?': zu flach. Stell das Kamera-Handy höher.':e<45?': knapp. Steiler wäre sicherer.':': gut.')+(i.contrast<8&&!game?' Dunkle Figuren und Felder sehen fast gleich aus. Mit einem Bild vom leeren Brett klappt es zuverlässiger.':'');c=e>=45?'ok':'warn'}
      B.push(['accept',game?'Weiterspielen':'Weiter zur Uhr',1],['edit','Ecken ändern']);if(i.ok&&!game)B.push(['empty','Genauer machen: leeres Brett aufnehmen'])}
    else if(M==='empty'){t='Leeres Brett aufnehmen';m=cam.err||'Nimm alle Figuren vom Brett. Lass Handy und Brett dabei stehen und nimm die Hände aus dem Bild.';c=cam.err?'warn':'';B.push(['shoot','Aufnehmen',1],['accept','Überspringen'])}
    else if(M==='refill'){t='Figuren wieder aufstellen';m=game?'Stell die Figuren wieder so hin wie im Spiel, dann geht es weiter.':'Stell die Grundstellung wieder auf. Die blauen Umrisse zeigen, wohin.';c='';B.push(['accept',game?'Weiterspielen':'Weiter zur Uhr',1])}
    else if(M==='run'){t='Livebild';m='Die blauen Umrisse sollten auf den Figuren liegen.';B.push(['close','Zurück zur Uhr',1],['edit','Neu ausrichten'])}
    q('header b').textContent=t;q('.rm-txt').textContent=m;q('.rm-txt').className='rm-txt '+c;
    const k=JSON.stringify(B);if(k!==btnKey){btnKey=k;q('.rm-btns').innerHTML=B.map(b=>`<button data-a="${b[0]}" class="${b[2]?'pri':''}">${b[1]}</button>`).join('')}
    const act=M==='align'||M==='check',S=(k,o)=>{const l=q(`[data-k=${k}]`),i=l.querySelector('input');l.hidden=!act||!o;if(o&&document.activeElement!==i){i.min=o.min;i.max=o.max;i.step=o.step||'any';i.value=o.val}};
    S('ev',cam&&cam.ev);S('fd',cam&&cam.fd);q('[data-a=lens]').hidden=!act||!(cam.lenses>1);chips();draw();
  }
  let rt=0;el.addEventListener('input',e=>{const l=e.target.closest('[data-k]');if(!l)return;const v=+e.target.value;clearTimeout(rt);rt=setTimeout(()=>opts.send({t:'set',k:l.dataset.k,v}),80)});
  el.addEventListener('change',e=>e.target.blur());
  el.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;const a=b.dataset.a;
    if(b.dataset.z){const v=V(),z=+b.dataset.z;let f=[v.cx,v.cy];if(cam.corners)f=[0,1].map(k=>cam.corners.reduce((s,p)=>s+p[k],0)/4);lv=clampV({z,cx:f[0],cy:f[1]});sendView(true);draw();chips();return}
    if(a==='close'){if(cam&&cam.back)opts.send({t:'cancel'});close();return}
    if(a==='accept'){opts.send({t:'accept'});close();return}
    if(a==='af')opts.send({t:'set',k:'af'});else if(a)opts.send({t:a})});
  function close(){el.hidden=true;loop++;opts.onclose&&opts.onclose()}
  return{
    open(){if(!el.hidden)return;el.hidden=false;lv=null;btnKey='';size();ui();run(++loop)},close,
    update(s){st=s;cam=s&&s.cam;if(drag==null)corners=cam&&cam.corners?cam.corners.map(p=>p.slice()):null;ui()},refresh:ui,
    get opened(){return!el.hidden}};
}
