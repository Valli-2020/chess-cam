/* Partie-Ansicht für Uhr und Kamera: Brett, Zugliste, Bewertung, Korrektur, PGN */
const DE=s=>s.replace(/[NBRQ]/g,c=>({N:'S',B:'L',R:'T',Q:'D'}[c]));
const VAL={p:1,n:3,b:3,r:5,q:9,k:0};
const WIN=(cp,mate)=>mate!=null?(mate>0?100:0):50+50*(2/(1+Math.exp(-.00368208*cp))-1);
const CLS={best:['★','Bester Zug','#7cc47f'],great:['✓','Sehr gut','#7cc47f'],good:['·','Gut','#9aa0a6'],inacc:['?!','Ungenau','#e8c14a'],mistake:['?','Fehler','#ee9147'],blunder:['??','Patzer','#e5484d']};
const PIECES={
 p:'<circle cx="22" cy="14" r="6.5"/><path d="M15 38h14c0-7-4-9-4-16h-6c0 7-4 9-4 16z"/>',
 r:'<path d="M13 8h5v4h3V8h3v4h3V8h5v9H13z"/><path d="M16 19h13l2 13H14zM12 34h21v4H12z"/>',
 n:'<path d="M14 38h18c1-12-1-24-13-27l-2-4-2 6c-4 3-6 7-7 12l4 3 6-4c0 5-5 7-4 14z"/>',
 b:'<circle cx="22.500" cy="7" r="3"/><path d="M22.500 11c-6 4-8 9-5 14h10c3-5 1-10-5-14zM17 27h11l2 6H15zM12 35h21v3H12z"/>',
 q:'<path d="M9 13l6 9 2-13 5.500 11L28 9l2 13 6-9-4 18H13z"/><path d="M13 33h19v5H13z"/>',
 k:'<path d="M20.500 4h4v4h4v4h-4v5h-4v-5h-4V8h4z"/><path d="M22.500 18c-6-5-14-1-12 6 1 3 3 5 4 8h16c1-3 3-5 4-8 2-7-6-11-12-6z"/><path d="M13 34h19v4H13z"/>'};
const pieceSvg=c=>{const w=c!==c.toLowerCase();return`<svg viewBox="0 0 45 45" fill="${w?'#f3e2b8':'#5b2723'}" stroke="${w?'#5a4220':'#1c0b09'}" stroke-width="1.6" stroke-linejoin="round">${PIECES[c.toLowerCase()]}</svg>`};
const evalText=a=>!a?'':a.mate!=null?(a.mate===0?'Matt':'#'+a.mate):(a.cp>=0?'+':'')+(a.cp/100).toFixed(1);

/* Bewertung eines Zugs: a = vor dem Zug, b = danach (beide aus Sicht von Weiß), white = Weiß am Zug */
function rate(a,b,uci,white){
  if(!a||!b)return null;
  const s=white?1:-1,wa=WIN(a.cp,a.mate),wb=b.mate===0?(white?100:0):WIN(b.cp,b.mate),d=Math.max(0,s*(wa-wb));
  const k=a.best===uci?'best':d<2?'great':d<5?'good':d<10?'inacc':d<20?'mistake':'blunder';
  return{k,loss:d,acc:Math.max(0,Math.min(100,103.1668*Math.exp(-.04354*d)-3.1669))};
}
/* Baut aus Zugliste und Analyse alle abgeleiteten Daten */
function annotate(st){
  const ch=new Chess(),out=[],fens=[ch.fen()];
  for(const m of st.moves){let r;try{r=ch.move(m.san)}catch(e){break}
    fens.push(ch.fen());out.push({...m,uci:r.from+r.to+(r.promotion||''),white:r.color==='w'})}
  const an=st.analysis||{};
  out.forEach((m,i)=>m.rate=rate(an[fens[i]],an[fens[i+1]],m.uci,m.white));
  const acc=w=>{const a=out.filter(m=>m.white===w&&m.rate).map(m=>m.rate.acc);return a.length?a.reduce((x,y)=>x+y,0)/a.length:null};
  return{moves:out,fens,an,acc:[acc(true),acc(false)]};
}
function material(fen){
  const n={},full={p:8,n:2,b:2,r:2,q:1};for(const c of fen.split(' ')[0])if(/[a-z]/i.test(c))n[c]=(n[c]||0)+1;
  let d=0;const cap=[[],[]];for(const k in full){d+=VAL[k]*((n[k.toUpperCase()]||0)-(n[k]||0));
    for(let i=n[k]||0;i<full[k];i++)cap[0].push(k);for(let i=n[k.toUpperCase()]||0;i<full[k];i++)cap[1].push(k.toUpperCase())}
  return{diff:d,cap};
}
function pgn(st){
  const d=new Date(st.date||Date.now()),p=n=>String(n).padStart(2,'0'),res=st.result||'*',an=annotate(st);
  const clk=ms=>{const s=Math.max(0,Math.round(ms/1000));return`${s/3600|0}:${p((s/60|0)%60)}:${p(s%60)}`};
  let t=`[Event "Partie am Brett"]\n[Site "?"]\n[Date "${d.getFullYear()}.${p(d.getMonth()+1)}.${p(d.getDate())}"]\n[Round "?"]\n[White "Weiß"]\n[Black "Schwarz"]\n[Result "${res}"]\n\n`,l='';
  an.moves.forEach((m,i)=>{const e=an.an[an.fens[i+1]],c=[];
    if(e&&!(e.mate===0))c.push(`[%eval ${e.mate!=null?'#'+e.mate:(e.cp/100).toFixed(2)}]`);if(m.clk!=null)c.push(`[%clk ${clk(m.clk)}]`);
    l+=(m.white?`${i/2+1}. `:c.length||i===0?`${(i+1)/2}... `:'')+m.san+' '+(c.length?`{ ${c.join(' ')} } `:'')});
  return t+l+res+'\n';
}
function copyText(t){
  const a=document.createElement('textarea');a.value=t;a.style.cssText='position:fixed;opacity:0';(document.querySelector('.rv')||document.body).append(a);a.focus();a.select();a.setSelectionRange(0,t.length);
  let ok=false;try{ok=document.execCommand('copy')}catch(e){}a.remove();return ok;
}

/* Liste gespeicherter Partien */
function GamesList(list,open){
  const el=document.createElement('div');el.className='rv';el.innerHTML='<header><b>Frühere Partien</b><span class="rv-res"></span><button aria-label="Schließen">✕</button></header><div class="rv-main rv-games"></div>';
  el.querySelector('button').onclick=()=>el.remove();const m=el.querySelector('.rv-main');document.body.append(el);
  if(!list.length)m.textContent='Noch keine Partien gespeichert.';
  for(const g of list){const b=document.createElement('button');b.textContent=new Date(g.date).toLocaleString('de-DE',{dateStyle:'medium',timeStyle:'short'})+' · '+Math.ceil(g.moves.length/2)+' Züge · '+(g.result==='*'?'offen':g.result);b.onclick=()=>open({...g,archived:true,alts:[]});m.append(b)}
}
/* opts: send(msg), visible() -> Bewertung zeigen?, onclose() */
function Review(opts){
  const el=document.createElement('div');el.className='rv';el.hidden=true;
  el.innerHTML=`<header><b>Partie</b><span class="rv-res"></span><button data-a="close" aria-label="Schließen">✕</button></header>
  <div class="rv-main"><div class="rv-boardrow"><div class="rv-bar"><i></i></div><div class="rv-board"></div></div>
  <div class="rv-mat"></div><div class="rv-info"></div>
  <svg class="rv-graph" preserveAspectRatio="none" viewBox="0 0 100 40"></svg>
  <div class="rv-nav"><button data-a="first">⏮</button><button data-a="prev">◀</button><button data-a="next">▶</button><button data-a="last">⏭</button></div>
  <div class="rv-fix"></div><div class="rv-list"></div>
  <div class="rv-acts"><button data-a="copy">PGN kopieren</button><button data-a="fix">Zug korrigieren</button></div>
  <div class="rv-end"></div></div>`;
  document.body.append(el);const q=s=>el.querySelector(s);
  let st=null,cur=0,fixing=false,flip=false,note='';
  const names={'1-0':'Weiß gewinnt','0-1':'Schwarz gewinnt','1/2-1/2':'Remis'};
  function draw(){
    if(el.hidden||!st)return;const A=annotate(st),show=opts.visible(st),N=A.moves.length;cur=Math.max(0,Math.min(cur,N));
    const fen=A.fens[cur],m=A.moves[cur-1],b=new Array(64).fill('');let i=0;
    for(const c of fen.split(' ')[0]){if(c==='/')continue;if(c>='1'&&c<='8')i+=+c;else b[i++]=c}
    const sq=s=>(8-s[1])*8+s.charCodeAt(0)-97,hl=m?[sq(m.uci.slice(0,2)),sq(m.uci.slice(2,4))]:[],col=m&&show&&m.rate?CLS[m.rate.k][2]:'#c9a24b';
    q('.rv-board').innerHTML=b.map((c,k)=>`<div class="${((k>>3)+k)%2?'d':'l'}"${hl.includes(k)?` style="box-shadow:inset 0 0 0 99px ${col}88"`:''}>${c?pieceSvg(c):''}${k%8===0?`<u>${8-(k>>3)}</u>`:''}${k>55?`<s>${'abcdefgh'[k-56]}</s>`:''}</div>`).join('');
    const e=A.an[fen];q('.rv-bar').hidden=!show;
    if(show&&e)q('.rv-bar i').style.height=(e.mate===0?(fen.split(' ')[1]==='b'?100:0):WIN(e.cp,e.mate))+'%';
    const M=material(fen);q('.rv-mat').innerHTML=[0,1].map(w=>{const v=w?-M.diff:M.diff;return`<span><em>${w?'Schwarz':'Weiß'}</em> ${M.cap[w].map(pieceSvg).join('')} <b>${v>0?'+'+v:''}</b>${show&&st.result&&A.acc[w]!=null?`<small>Genauigkeit ${A.acc[w].toFixed(0)} %</small>`:''}</span>`}).join('');
    let t='';
    if(m){t=`<b>${(cur+1)>>1}${m.white?'.':'…'} ${DE(m.san)}</b>`;if(!m.sure)t+=' <span class="q">unsicher erkannt</span>';
      if(show){if(m.rate){const c=CLS[m.rate.k];t+=` <span style="color:${c[2]}">${c[0]} ${c[1]}</span>`}if(e)t+=` <span>${evalText(e)}</span>`;
        const p=A.an[A.fens[cur-1]];if(p&&p.best&&m.rate&&m.rate.k!=='best'){let s='';try{s=new Chess(A.fens[cur-1]).move({from:p.best.slice(0,2),to:p.best.slice(2,4),promotion:p.best[4]}).san}catch(x){}if(s)t+=`<br><small>Besser war ${DE(s)} (${evalText(p)})</small>`}}}
    else t=N?'Grundstellung':'Noch keine Züge';
    if(!show&&N)t+='<br><small>Bewertung erscheint nach der Partie</small>';
    q('.rv-info').innerHTML=t+(note?`<br><small>${note}</small>`:'');
    const g=q('.rv-graph');g.style.display=show&&N>1?'':'none';
    if(show&&N>1){const pt=A.fens.map((f,k)=>{const a=A.an[f];return a?[k/N*100,40-.4*(a.mate===0?(f.split(' ')[1]==='b'?100:0):WIN(a.cp,a.mate))]:null}).filter(Boolean);
      g.innerHTML=`<rect width="100" height="40" fill="#2a2a2e"/>${pt.length>1?`<path fill="#e9e6df" d="M${pt[0][0]} 40L${pt.map(p=>p.map(v=>v.toFixed(2)).join(' ')).join('L')}L${pt[pt.length-1][0]} 40z"/>`:''}<path stroke="#77777c" stroke-width=".3" d="M0 20H100"/><path stroke="#c9a24b" stroke-width=".7" d="M${cur/N*100} 0V40"/>`}
    q('.rv-list').innerHTML=A.moves.map((m,k)=>`${m.white?`<span class="n">${k/2+1}.</span>`:''}<button data-p="${k+1}" class="${k+1===cur?'on':''}${m.sure?'':' q'}">${DE(m.san)}${m.sure?'':' <sup>unsicher</sup>'}${show&&m.rate&&m.rate.k!=='good'?`<i style="color:${CLS[m.rate.k][2]}">${CLS[m.rate.k][0]}</i>`:''}</button>`).join('');
    const live=!st.archived;q('[data-a=fix]').hidden=!live||!m;q('.rv-fix').hidden=!fixing||!m||!live;
    if(fixing&&m&&live){const legal=new Chess(A.fens[cur-1]).moves(),alt=(st.alts&&st.alts[cur]||[]).filter(s=>legal.includes(s)),rest=legal.filter(s=>!alt.includes(s)).sort();
      q('.rv-fix').innerHTML=`<p>Welcher Zug wurde wirklich gespielt?</p>${alt.concat(rest).map((s,k)=>`<button data-f="${s}" class="${k<alt.length?'alt':''}">${DE(s)}</button>`).join('')}<button data-d="1">Kein Zug, Eintrag löschen</button>`}
    q('.rv-res').textContent=st.result?names[st.result]||'':'';
    q('.rv-end').innerHTML=live&&!st.result&&N?'<p>Partie beenden</p><button data-r="1-0">1–0</button><button data-r="1/2-1/2">Remis</button><button data-r="0-1">0–1</button>':live&&st.result&&N?'<button data-a="diag">Testbilder für die Fehlersuche speichern</button>':'';
    if(st.diag&&live)q('.rv-end').insertAdjacentHTML('beforeend','<p></p>'),q('.rv-end p').textContent=st.diag;
    const on=q('.rv-list .on');if(on){const l=q('.rv-list'),d=on.getBoundingClientRect().top-l.getBoundingClientRect().top;if(d<0||d>l.clientHeight-48)l.scrollTop+=d-l.clientHeight/2};
  }
  el.addEventListener('click',ev=>{const b=ev.target.closest('button');if(!b)return;const d=b.dataset;note='';
    if(d.p){cur=+d.p;fixing=false}
    if(d.f){opts.send({t:'fix',ply:cur,san:d.f});fixing=false;note='Korrektur wird übernommen …';setTimeout(()=>{note='';draw()},2500)}
    if(d.d){opts.send({t:'drop',ply:cur});fixing=false}
    if(d.r)opts.send({t:'over',result:d.r});
    const a=d.a,N=st?st.moves.length:0;
    if(a==='first')cur=0;if(a==='prev')cur=Math.max(0,cur-1);if(a==='next')cur=Math.min(N,cur+1);if(a==='last')cur=N;
    if(a==='fix')fixing=!fixing;if(a==='diag')opts.send({t:'diag'});
    if(a==='copy'){const t=pgn(opts.visible(st)?st:{...st,analysis:{}});if(window.App&&App.share)App.share(t);else note=copyText(t)?'PGN kopiert':'Kopieren hat nicht geklappt'}
    if(a==='close'){el.hidden=true;opts.onclose&&opts.onclose();return}
    draw()});
  return{open(s,ply,fix){st=s;el.hidden=false;cur=ply??s.moves.length;fixing=!!fix;note='';draw()},
    update(s){if(st&&st.archived&&!el.hidden)return;const end=!st||cur>=st.moves.length;st=s;if(end&&!fixing)cur=s.moves.length;if(!fixing)draw()},
    get opened(){return!el.hidden}};
}
