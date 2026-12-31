/* Bot-Zug auf dem iPhone: Brett mit Pfeil und Schritt-für-Schritt-Anweisung */
const ACC={p:'Bauern',n:'Springer',b:'Läufer',r:'Turm',q:'Dame',k:'König'};
const acc=(p,w)=>(p==='q'?'die ':'den ')+(w?(p==='q'?'weiße ':'weißen '):(p==='q'?'schwarze ':'schwarzen '))+ACC[p];
function steps(m){
  const s=[],w=m.white;
  if(m.captured){const q=m.flags.includes('e')?m.to[0]+m.from[1]:m.to;s.push('Nimm '+acc(m.captured,!w)+' von '+q+' vom Brett.'+(m.flags.includes('e')?' (en passant)':''))}
  s.push('Zieh '+acc(m.piece,w)+' von '+m.from+' nach '+m.to+'.');
  const r=m.from[1];if(m.flags.includes('k'))s.push('Rochade: Stell den Turm von h'+r+' nach f'+r+'.');if(m.flags.includes('q'))s.push('Rochade: Stell den Turm von a'+r+' nach d'+r+'.');
  if(m.promotion)s.push('Tausche den Bauern auf '+m.to+' gegen '+(m.promotion==='q'?'eine Dame':'einen '+ACC[m.promotion])+'.');
  return s;
}
function BotPanel(opts){
  const el=document.createElement('div');el.className='rv bp';el.hidden=true;
  el.innerHTML='<div class="rv-main" style="padding-top:6px"><div class="hd"><h3></h3><button class="x" aria-label="Zur Uhr">✕</button></div><div class="wrap"><div class="rv-board"></div><svg class="arr" viewBox="0 0 8 8"></svg></div><ol></ol><div class="go"></div></div>';
  document.body.append(el);const q=s=>el.querySelector(s);let key='',closed='';
  q('.x').onclick=()=>{closed=key;key='';el.hidden=true;opts.onclose()};
  function board(fen,flip,arrows){
    const b=[];for(const c of fen.split(' ')[0]){if(c==='/')continue;if(c>='1'&&c<='8')for(let i=0;i<+c;i++)b.push('');else b.push(c)}
    const hl=new Set(arrows.flat()),nm=k=>'abcdefgh'[k%8]+(8-(k>>3)),ord=[...b.keys()];if(flip)ord.reverse();
    q('.rv-board').innerHTML=ord.map((k,i)=>`<div class="${((k>>3)+k)%2?'d':'l'}"${hl.has(nm(k))?' style="box-shadow:inset 0 0 0 99px #ffd23f77"':''}>${b[k]?pieceSvg(b[k]):''}${i%8===0?`<u>${8-(k>>3)}</u>`:''}${i>55?`<s>${'abcdefgh'[k%8]}</s>`:''}</div>`).join('');
    const xy=s=>{const x=s.charCodeAt(0)-97,y=8-s[1];return flip?[7.5-x,7.5-y]:[x+.5,y+.5]};
    q('.arr').innerHTML=arrows.map(([a,b],i)=>{const s=arrows.length>1?(i?.2:-.2):0,[x,y0]=xy(a),[u,v0]=xy(b),y=y0+s,v=v0+s,l=Math.hypot(u-x,v-y),dx=(u-x)/l,dy=(v-y)/l,e=[u-dx*.42,v-dy*.42],n=.24;
      return`<path d="M${x+dx*.2} ${y+dy*.2}L${e[0]} ${e[1]}" stroke="#d8261c" stroke-width=".15" opacity=".9"/><path d="M${u-dx*.05} ${v-dy*.05}L${e[0]-dy*n} ${e[1]+dx*n}L${e[0]+dy*n} ${e[1]-dx*n}z" fill="#d8261c" opacity=".9"/>`}).join('');
  }
  function buttons(B){q('.go').textContent='';for(const [t,f,p] of B){const b=document.createElement('button');b.textContent=t;if(p)b.className='pri';b.onclick=f;q('.go').append(b)}}
  function list(L,num){q('ol').textContent='';L.forEach((t,i)=>{const l=document.createElement('li'),n=document.createElement('b'),s=document.createElement('span');n.textContent=num&&L.length>1?i+1+'.':'';if(!n.textContent)l.style.gridTemplateColumns='1fr',n.style.display='none';s.textContent=t;l.append(n,s);q('ol').append(l)})}
  return{
    move(m,elo,flip,done,wrong,force){const k='m'+m.ply+m.fen+m.san;if(k===closed&&!force)return;closed='';el.hidden=false;if(k===key)return;key=k;const r=m.from[1],A=[[m.from,m.to]];if(m.flags.includes('k'))A.push(['h'+r,'f'+r]);if(m.flags.includes('q'))A.push(['a'+r,'d'+r]);
      q('h3').textContent='Bot ('+elo+') zieht '+DE(m.san);board(m.fen,flip,A);list(steps(m),true);buttons([['Erledigt',done,1],['Die Stellung stimmt nicht',wrong]])},
    ask(fen,m,flip,yes,no,force){const k='a'+fen+m.san;if(k===closed&&!force)return;closed='';el.hidden=false;if(k===key)return;key=k;q('h3').textContent='Habe ich das richtig gesehen?';board(fen,flip,[[m.from,m.to]]);list(['Dein Zug: '+DE(m.san)+' ('+m.from+' nach '+m.to+')']);buttons([['Stimmt',yes,1],['Nein, korrigieren',no]])},
    hide(){el.hidden=true;key=''},reset(){el.hidden=true;key=closed=''},get opened(){return!el.hidden}};
}
