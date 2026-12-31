import re
src=open('e3.py').read();INIT=re.search(r'INIT="""(.*?)"""',src,re.S).group(1)
from playwright.sync_api import sync_playwright
B='http://localhost:8080'
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'])
    s=b.new_page();s.goto('http://localhost:8099/sim.html');s.wait_for_function('window.ready',timeout=60000);F=s.evaluate("frames_('immortal',55,0,1.3)");s.close();log=[]
    cam=b.new_context(viewport={'width':412,'height':860}).new_page();cam.on('pageerror',lambda e:log.append(str(e)))
    cam.add_init_script(INIT.split('MediaStreamTrack.prototype.getCapabilities')[0]) # Gerät ohne Zoom, Helligkeit, Fokus
    cam.goto(B+'/cam.html');cam.wait_for_timeout(800)   # noch kein Brett im Bild
    k=b.new_context(viewport={'width':390,'height':664},device_scale_factor=2,has_touch=True,is_mobile=True).new_page();k.on('pageerror',lambda e:log.append(str(e)))
    k.goto(B+'/?k=test');k.wait_for_function('rm.opened');k.wait_for_timeout(1200);k.screenshot(path='h_search.png');k.wait_for_function('st.cam.corners',timeout=15000);k.wait_for_timeout(400);k.screenshot(path='h_hand.png')
    cam.evaluate('d=>__set(d)',F['o'][0]);k.wait_for_function("st.cam.mode==='check'",timeout=20000);print('Brett später ins Bild: gefunden')
    k.evaluate("document.querySelector('.rm [data-a=close]').click()");k.wait_for_timeout(500);print('ohne Kamera',k.evaluate("[rm.opened,$('msg').textContent]"))
    k.reload();k.wait_for_function("rm.opened&&st.cam.mode==='check'",timeout=8000);k.evaluate("document.querySelector('[data-a=accept]').click()");k.wait_for_function('st.ready');k.wait_for_timeout(400)
    k.tap('#s1');k.wait_for_timeout(700)
    for i in range(8):
        cam.evaluate('d=>__set(d)',F['o'][i+1]);cam.wait_for_timeout(150);k.tap('#s%d'%(i%2));k.wait_for_function('n=>st.moves.length>=n',arg=i+1,timeout=20000)
    print([x['san'] for x in cam.evaluate('game.moves')]==F['m'][:8]);k.reload();k.wait_for_function('st&&st.moves.length==8');k.wait_for_timeout(500);print('Neuladen',k.evaluate('[rm.opened,active,moves]'))
    k.tap('#settings');k.wait_for_timeout(200);k.screenshot(path='h_set.png');k.tap('#cancel');k.tap('#reset');k.wait_for_timeout(600);k.tap('#settings');k.tap('#games');k.wait_for_timeout(600);k.screenshot(path='h_games.png');print(k.evaluate("document.querySelectorAll('.rv-games button').length"),'Partie gespeichert');print('Fehler',log);b.close()
