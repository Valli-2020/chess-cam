import json,re,time
from playwright.sync_api import sync_playwright
B='http://localhost:8080'
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'])
    s=b.new_page();s.goto('http://localhost:8099/sim.html');s.wait_for_function('window.ready',timeout=60000);F=s.evaluate("frames_('opera',58,0)");s.close()
    cc=b.new_context(viewport={'width':412,'height':860},device_scale_factor=2,has_touch=True);cam=cc.new_page()
    log=[]
    for n,pg in (('cam',cam),):
        pg.on('console',lambda m,n=n:log.append((n,m.type,m.text)) if m.type in('error','warning') else 0);pg.on('pageerror',lambda e,n=n:log.append((n,'EXC',str(e))))
    cam.add_init_script("""const c=document.createElement('canvas');c.width=960;c.height=1280;const x=c.getContext('2d');let im=new Image(),hand=0;window.__set=(d,h)=>new Promise(r=>{const i=new Image();i.onload=()=>{im=i;r()};i.src=d});window.__hand=h=>hand=h;
      setInterval(()=>{x.drawImage(im,0,0,960,1280);if(hand){x.fillStyle='#d9a27a';x.fillRect(350+Math.random()*60,300+Math.random()*60,610,170)}const d=x.getImageData(0,0,8,8);x.putImageData(d,0,0)},60);
      navigator.mediaDevices.getUserMedia=async()=>c.captureStream(15);""")
    cam.goto(B+'/cam.html');cam.evaluate('d=>__set(d)',F['o'][0]);cam.wait_for_function("mode==='align'",timeout=20000)
    cam.screenshot(path='e_align.png')
    # Ecken per Ziehen setzen
    for i,(x,y) in enumerate(F['P']):
        r=cam.evaluate("(()=>{const r=$('view').getBoundingClientRect();return[r.left,r.top,r.width,r.height]})()");h=cam.locator(f'#h{i}').bounding_box()
        cam.mouse.move(h['x']+28,h['y']+28);cam.mouse.down();cam.mouse.move(r[0]+x*r[2],r[1]+y*r[3],steps=4)
        if i==1:cam.screenshot(path='e_drag.png')
        cam.mouse.up()
    cam.wait_for_timeout(500);cam.click('text=Übernehmen');cam.wait_for_function("mode==='check'",timeout=30000);cam.screenshot(path='e_check.png');print(cam.evaluate('calib'))
    cam.click('text=Passt');cam.wait_for_timeout(600);cam.screenshot(path='e_qr.png')
    kc=b.new_context(viewport={'width':390,'height':760},device_scale_factor=2,has_touch=True,is_mobile=True);k=kc.new_page()
    k.on('console',lambda m:log.append(('clock',m.type,m.text)) if m.type in('error','warning') else 0);k.on('pageerror',lambda e:log.append(('clock','EXC',str(e))))
    k.goto(B+'/');k.wait_for_function('st&&st.ready',timeout=10000);k.screenshot(path='e_clock0.png')
    k.tap('#settings');k.select_option('#live','1');k.screenshot(path='f_set.png');k.tap('.primary');k.wait_for_timeout(300);k.tap('#s1');k.wait_for_timeout(700)
    for i,m in enumerate(F['m'][:12]):
        cam.evaluate('__hand(1)');cam.wait_for_timeout(250);cam.evaluate('d=>__set(d)',F['o'][i+1]);
        if i%5!=3: cam.evaluate('__hand(0)')
        cam.wait_for_timeout(120);k.tap('#s%d'%(i%2))
        if i%5==3: cam.wait_for_timeout(900);cam.evaluate('__hand(0)')
        t=time.time();k.wait_for_function('n=>st.moves.length>=n',arg=i+1,timeout=20000)
        if i in(0,3,10):print('Zug',i+1,'erkannt nach',round(time.time()-t,2),'s')
        if i==20:k.screenshot(path='e_clock1.png');cam.screenshot(path='e_run.png')
    k.wait_for_timeout(2500);k.screenshot(path='f_live.png');cam.screenshot(path='f_cam.png');print('peers',cam.evaluate('peers'))
    L=lambda:[x['san']+('' if x['sure'] else '?') for x in cam.evaluate('game.moves')]
    print(L());k.tap('#game');k.wait_for_timeout(400);k.screenshot(path='f_rev.png')
    k.evaluate("document.querySelector('[data-p=\"4\"]').click()");k.tap('[data-a=fix]');k.wait_for_timeout(200);k.screenshot(path='f_fix.png');k.evaluate("document.querySelector('[data-f=\"Nc6\"]').click()");k.wait_for_timeout(3500);print('nach Fehlkorrektur',L(),cam.evaluate('game.warn'))
    k.evaluate("document.querySelector('[data-p=\"4\"]').click()");k.wait_for_timeout(100);k.evaluate("document.querySelector('[data-a=fix]').click()");k.wait_for_timeout(200);k.evaluate("document.querySelector('[data-f=\"d6\"]').click()");k.wait_for_timeout(3500);print('zurück',L(),cam.evaluate('game.warn'))
    k.evaluate("document.querySelector('[data-a=last]').click()");k.wait_for_timeout(200)
    k.reload();k.wait_for_function('st&&st.moves.length==12',timeout=8000);print('nach Neuladen',k.evaluate('[active,running,moves,rem.map(Math.round)]'))
    k.tap('#s0');k.wait_for_timeout(300);print('weiter',k.evaluate('running'))
    k.evaluate("rem[active]=300");k.wait_for_timeout(1500);print('Zeit',k.evaluate('[over]'),cam.evaluate('[game.result]'))
    k.tap('#reset');k.wait_for_timeout(800);print('neu',cam.evaluate('[game.moves.length,game.on,store.get("games").map(g=>[g.moves.length,g.result])]'),k.evaluate('[active,moves]'))
    print('log',[l for l in log if 'willRead' not in l[2]]);b.close()
