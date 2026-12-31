import re,base64
from playwright.sync_api import sync_playwright
INIT=re.search(r'INIT="""(.*?)"""',open('e3.py').read(),re.S).group(1);B='http://localhost:8080'
F=lambda n:'data:image/jpeg;base64,'+base64.b64encode(open(f'fr/{n}.jpg','rb').read()).decode()
with sync_playwright() as p:
    b=p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required']);log=[]
    def pg(n,w,h,t=True):
        g=b.new_context(viewport={'width':w,'height':h},has_touch=t).new_page();g.on('pageerror',lambda e:log.append((n,str(e)[:300])));return g
    cam=pg('cam',412,860);cam.add_init_script(INIT);k=pg('eins',390,760)
    cam.goto(B+'/cam.html');cam.evaluate('d=>__set(d)',F('start'));cam.evaluate("getUrls=()=>{};urls=['http://192.168.43.1:8080/?k=abcdefghij1234567890'];ui()");cam.wait_for_timeout(300);cam.screenshot(path='h_qr.png')
    k.goto(B+'/?k=test');k.wait_for_function("rm.opened&&st.cam.mode==='check'",timeout=40000)
    k.evaluate("document.querySelector('.rm [data-a=accept]').click()");k.wait_for_function('st.ready&&!rm.opened',timeout=9000);k.wait_for_timeout(800);k.tap('#s1');k.wait_for_timeout(1200)
    for n in(1,2,3):
        cam.evaluate('d=>__set(d)',F(str(n)));k.wait_for_timeout(300);k.tap('#s0' if n%2 else '#s1');k.wait_for_function('n=>st.moves.length>=n',arg=n,timeout=20000)
    print('laufend gesichert:',cam.evaluate("store.get('games',[]).map(g=>[g.moves.map(m=>m.san),g.result])"),k.evaluate('[active,moves,rem.map(Math.round)]'));k.close()
    d=pg('zwei',1366,768,False);d.goto(B+'/?k=test');d.wait_for_function('st&&st.on',timeout=9000);d.wait_for_timeout(500)
    print('übernommen:',d.evaluate('[active,moves,running,rem.map(Math.round),rm.opened]'))
    d.click('#s1');d.wait_for_timeout(300);cam.evaluate('d=>__set(d)',F('4'));d.wait_for_timeout(300);d.click('#s1');d.wait_for_function('st.moves.length>=4',timeout=20000);print('weiter:',d.evaluate('[st.moves.map(m=>m.san),active,moves]'))
    d.reload();d.wait_for_function('st&&st.on');d.wait_for_timeout(500);print('neu geladen:',d.evaluate('[active,moves,running]'))
    q=pg('quer',844,390);q.goto(B+'/?k=test');q.wait_for_function('st&&st.on');q.evaluate('openGame(3)');q.wait_for_timeout(900);q.screenshot(path='h_quer_rv.png');q.keyboard.press('ArrowLeft');print('Pfeil:',q.evaluate("document.querySelector('.rv-info b').textContent"))
    d.evaluate("reset();send({t:'new',cfg:setupMsg()})");d.wait_for_timeout(800);print('neue Partie:',d.evaluate('[active,moves,st.moves.length,st.on]'),cam.evaluate("store.get('games').length"))
    print('Fehler',log);b.close()
