import re,base64,json,time,io,zipfile
from playwright.sync_api import sync_playwright
INIT=re.search(r'INIT="""(.*?)"""',open('e3.py').read(),re.S).group(1);B='http://localhost:8080'
F=lambda n:'data:image/jpeg;base64,'+base64.b64encode(open(f'fr/{n}.jpg','rb').read()).decode()
with sync_playwright() as p:
    b=p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required']);log=[]
    cam=b.new_context(viewport={'width':412,'height':860}).new_page();cam.add_init_script(INIT);k=b.new_context(viewport={'width':390,'height':760},device_scale_factor=2,has_touch=True,is_mobile=True).new_page()
    for n,g in(('cam',cam),('uhr',k)):
        g.on('console',lambda m,n=n:log.append((n,m.text[:200])) if m.type=='error' else 0);g.on('pageerror',lambda e,n=n:log.append((n,'EXC',str(e)[:300])))
    cam.goto(B+'/cam.html');cam.evaluate('d=>__set(d)',F('start'));k.goto(B+'/?k=test');k.wait_for_function("rm.opened&&st.cam.mode==='check'",timeout=40000);k.wait_for_timeout(700);k.screenshot(path='k_check.png');print('Winkel',cam.evaluate('cand.info'))
    A=lambda a:k.evaluate(f"document.querySelector('.rm [data-a={a}]').click()")
    A('empty');k.wait_for_function("st.cam.mode==='empty'");k.wait_for_timeout(300);A('shoot');k.wait_for_function("st.cam.err",timeout=9000);print('noch Figuren:',k.evaluate('st.cam.err'))
    cam.evaluate('d=>__set(d)',F('leer'));k.wait_for_timeout(500);k.screenshot(path='k_leer.png');A('shoot');k.wait_for_function("st.cam.mode==='refill'",timeout=9000);k.wait_for_timeout(500);k.screenshot(path='k_refill.png')
    cam.evaluate('d=>__set(d)',F('start2'));k.wait_for_timeout(600);A('accept');k.wait_for_function('st.ready&&!rm.opened',timeout=9000);k.wait_for_timeout(1500)
    k.tap('#s1');k.wait_for_timeout(1500)
    def ply(name,side,n,hand=True):
        if hand:cam.evaluate('__hand(1)');cam.wait_for_timeout(200)
        cam.evaluate('d=>__set(d)',F(name));cam.evaluate('__hand(0)');cam.wait_for_timeout(150);t=time.time();k.tap(f'#s{side}');k.wait_for_function('n=>st.moves.length>=n||$("ill").open',arg=n,timeout=25000);return round(time.time()-t,1)
    L=lambda:[x['san']+('' if x['sure'] else '?') for x in cam.evaluate('game.moves')]
    print(ply('1',0,1),L());r0=k.evaluate('[rem[1],moves]')
    print('illegal:',ply('ill',1,2));k.wait_for_function('$("ill").open',timeout=9000);print(k.evaluate("[$('ill-t').textContent,$('ill-m').textContent,$('ill-w').textContent,running]"));k.screenshot(path='k_ill.png')
    cam.evaluate('d=>__set(d)',F('zurueck'));k.tap('#ill-u');k.wait_for_timeout(1500);print('danach',L(),k.evaluate('[active,moves,running]'),r0)
    k.tap('#s1');k.wait_for_timeout(200)
    for i in range(2,8):print(ply(str(i),(i+1)%2,i),end=' ')
    print(L())
    print('ohne Zug:',ply('7',1,8,False));k.wait_for_function('$("ill").open',timeout=9000);print(k.evaluate("[$('ill-t').textContent,$('ill-w').textContent]"));k.screenshot(path='k_none.png');k.tap('#ill-u');k.wait_for_timeout(1500);print(L(),k.evaluate('[active,moves]'));k.tap('#s1');k.wait_for_timeout(200)
    for i in range(8,15):print(ply(str(i),(i+1)%2,i),end=' ')
    k.wait_for_timeout(2500);print(L())
    k.tap('#game');k.wait_for_timeout(500);k.evaluate("document.querySelector('[data-r=\"1-0\"]').click()");k.wait_for_timeout(2500);k.evaluate("document.querySelector('.rv-main').scrollTop=9999");k.wait_for_timeout(300);k.screenshot(path='k_log.png')
    h=k.evaluate("document.querySelector('.rv-log a').getAttribute('href')");z=k.request.get(B+h);print(z.status,z.headers.get('content-disposition'),len(z.body())//1024,'KB');open('/tmp/log.zip','wb').write(z.body());Z=zipfile.ZipFile('/tmp/log.zip');print(sorted(Z.namelist()))
    for l in Z.read('log.jsonl').decode().split('\n')[:400]:
        if l and json.loads(l)['e'] in('alarm','zug'):
            d=json.loads(l);print(l[:330] if d['e']=='alarm' or d['ply']==2 else (d['ply'],d['look'],d['san'],d['sure'],d['margin'],d['own'],d['frame'],d['ms']))
    print('Fehler',log);b.close()
