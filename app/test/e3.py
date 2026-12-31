import json,time
from playwright.sync_api import sync_playwright
B='http://localhost:8080'
INIT="""const c=document.createElement('canvas');c.width=960;c.height=1280;const x=c.getContext('2d');let im=new Image(),hand=0,Z=1;window.__log=[];window.__set=d=>new Promise(r=>{const i=new Image();i.onload=()=>{im=i;r()};i.src=d});window.__hand=h=>hand=h;
setInterval(()=>{x.fillStyle='#b0a070';x.fillRect(0,0,960,1280);x.drawImage(im,480-480*Z,640-640*Z,960*Z,1280*Z);if(hand){x.fillStyle='#d9a27a';x.fillRect(420+Math.random()*50,520+Math.random()*50,540,120)}},60);
navigator.mediaDevices.getUserMedia=async()=>c.captureStream(15);
MediaStreamTrack.prototype.getCapabilities=function(){return{zoom:{min:.5,max:8,step:.1},exposureCompensation:{min:-2,max:2,step:.1},focusMode:['manual','continuous'],focusDistance:{min:.1,max:5,step:.01}}};
MediaStreamTrack.prototype.applyConstraints=async function(q){const a=q.advanced[0];__log.push(a);if(a.zoom)Z=a.zoom};"""
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'])
    s=b.new_page();s.goto('http://localhost:8099/sim.html');s.wait_for_function('window.ready',timeout=60000)
    F=s.evaluate("frames_('opera',58,0,1.7)");G=s.evaluate("frames_('opera',52,-70,1.4)");s.close()
    log=[]
    def hook(n,g):
        g.on('console',lambda m:log.append((n,m.type,m.text)) if m.type=='error' else 0);g.on('pageerror',lambda e:log.append((n,'EXC',str(e))))
    cam=b.new_context(viewport={'width':412,'height':860},device_scale_factor=2).new_page();hook('cam',cam);cam.add_init_script(INIT)
    cam.goto(B+'/cam.html');cam.evaluate('d=>__set(d)',F['o'][0]);cam.evaluate("urls=['http://192.168.43.1:8080/?k=abc123xyz'];getUrls=()=>{};ui()");cam.wait_for_timeout(1500);cam.screenshot(path='g_qr.png')
    kc=b.new_context(viewport={'width':390,'height':760},device_scale_factor=2,has_touch=True,is_mobile=True);k=kc.new_page();hook('uhr',k)
    k.goto(B+'/?k=falsch');k.wait_for_timeout(1500);print('falscher Schlüssel:',k.evaluate("[peers,$('msg').textContent]"),k.evaluate("fetch('/api/frame?role=clock&k=falsch').then(r=>r.status)"))
    t=time.time();k.goto(B+'/?k=test');k.wait_for_function('rm.opened',timeout=8000)
    k.wait_for_function("st.cam.mode==='check'",timeout=30000);print('automatisch gefunden nach',round(time.time()-t,1),'s',cam.evaluate('[view,cand.info]'));k.wait_for_timeout(900);k.screenshot(path='g_check.png');cam.screenshot(path='g_cam.png')
    # Zoom per Knopf und Weitwinkel, Regler, Ecken ziehen
    k.tap('[data-z="0.5"]');k.wait_for_timeout(1500);print('Weitwinkel',cam.evaluate('[view,hw,mode]'));k.screenshot(path='g_wide.png')
    k.tap('[data-z="1.5"]');k.wait_for_timeout(1500);k.screenshot(path='g_zoom.png')
    k.evaluate("const r=document.querySelector('[data-k=ev] input');r.value=1;r.dispatchEvent(new Event('input',{bubbles:true}))");k.wait_for_timeout(400);k.evaluate("document.querySelector('[data-a=af]').click()");k.wait_for_timeout(300);print('Regler',cam.evaluate('__log.slice(-2)'))
    box=k.locator('.rm-stage canvas').bounding_box();q=k.evaluate("(()=>{const c=document.querySelector('.rm-stage canvas');const v=st.cam.corners.map(p=>p);return v})()")
    v=cam.evaluate('view');pt=[box['x']+((q[0][0]-v['cx'])*v['z']+.5)*box['width'],box['y']+((q[0][1]-v['cy'])*v['z']+.5)*box['height']]
    k.mouse.move(*pt);k.mouse.down();k.mouse.move(pt[0]+9,pt[1]-7,steps=3);k.wait_for_timeout(200);k.screenshot(path='g_drag.png');k.mouse.up();k.wait_for_timeout(500);n=cam.evaluate('corners');print('Ecke verschoben',[round(n[0][i]-q[0][i],3) for i in(0,1)])
    k.evaluate("document.querySelector('[data-a=apply]').click()");k.wait_for_function("st.cam.mode==='check'",timeout=20000);e=cam.evaluate('cand.corners');print('eingerastet, Abstand',max(min(((a[0]-c[0])**2+(a[1]-c[1])**2)**.5 for c in F['P']) for a in e))
    k.evaluate("document.querySelector('[data-a=accept]').click()");k.wait_for_function('st.ready&&!rm.opened',timeout=8000);k.wait_for_timeout(300);k.screenshot(path='g_clock.png')
    k.tap('#s1');k.wait_for_timeout(700);S=F
    def ply(i):
        cam.evaluate('__hand(1)');cam.wait_for_timeout(200);cam.evaluate('d=>__set(d)',S['o'][i+1]);cam.evaluate('__hand(0)');cam.wait_for_timeout(150);k.tap('#s%d'%(i%2));k.wait_for_function('n=>st.moves.length>=n',arg=i+1,timeout=20000)
    L=lambda:[x['san']+('' if x['sure'] else '?') for x in cam.evaluate('game.moves')]
    for i in range(14):ply(i)
    print('vor Umstellen',L());cam.wait_for_timeout(8500);print('dunkel',cam.evaluate('dark'))
    k.tap('#cam');k.wait_for_timeout(1500);k.screenshot(path='g_live.png')
    cam.evaluate('d=>__set(d)',G['o'][14]);k.evaluate("document.querySelector('[data-a=edit]').click()");k.wait_for_function("st.cam.mode==='check'",timeout=30000);k.wait_for_timeout(700);print('neu',cam.evaluate('[view,cand.info]'));k.screenshot(path='g_re.png')
    k.evaluate("document.querySelector('[data-a=accept]').click()");k.wait_for_function('st.ready',timeout=8000);k.wait_for_timeout(1800);k.tap('#pause');S=G
    for i in range(14,24):ply(i)
    print('nach Umstellen',L())
    fix=lambda n,m:(k.evaluate("([n,m])=>send({t:'fix',ply:n,san:m})",[n,m]),k.wait_for_timeout(5000))
    fix(14,'Qd7');print('Korrektur vor dem Umstellen',L()[12:]);fix(14,'Qe7');print('zurück',L()[12:])
    # Abbrechen des Ausrichtens
    k.tap('#cam');k.wait_for_timeout(500);k.evaluate("document.querySelector('[data-a=edit]').click()");k.wait_for_timeout(300);k.evaluate("document.querySelector('.rm [data-a=close]').click()");k.wait_for_function('st.ready',timeout=8000);k.wait_for_timeout(1200);k.tap('#pause')
    for i in range(24,33):ply(i)
    r=[x['san'] for x in cam.evaluate('game.moves')];print('richtig',sum(a==c for a,c in zip(r,F['m'])),'/',33,cam.evaluate('[game.result,game.warn]'))
    k.tap('#settings') if False else None
    k.evaluate("send({t:'games'})");k.wait_for_timeout(600);print('Liste',k.evaluate("document.querySelectorAll('.rv-games button').length"));print('Fehler',log);b.close()
