// Verbindung zwischen Uhr und Kamera über den Mini-Server in der App
function Link(role,key,onmsg,onstate){
  let es,box=[],busy=false,alive=0;const q='?role='+role+'&k='+encodeURIComponent(key||'');
  const open=()=>{es=new EventSource('/api/events'+q);
    es.onmessage=e=>{alive=Date.now();const m=JSON.parse(e.data);if(m.t==='ping'){onstate(m.peers);return}onstate(1);onmsg(m)};
    es.onerror=()=>{onstate(-1);if(es.readyState===2)fetch('/api/ok'+q).then(r=>r.status===403?onstate(-2):setTimeout(open,1000)).catch(()=>setTimeout(open,1000))}};
  setInterval(()=>{if(alive&&Date.now()-alive>9000){alive=Date.now();es.close();onstate(-1);open()}},3000);
  async function flush(){if(busy)return;busy=true;
    while(box.length){try{const r=await fetch('/api/send'+q,{method:'POST',body:JSON.stringify(box[0])});if(r.status===403){box=[];break}if(!r.ok)throw 0;box.shift()}
      catch(e){await new Promise(r=>setTimeout(r,500))}}busy=false}
  open();return{send(m){if(m.t==='view'||m.t==='zoom')box=box.filter((x,i)=>i===0||x.t!==m.t);box.push(m);flush()}};
}
