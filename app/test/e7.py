import re,base64
from playwright.sync_api import sync_playwright
INIT=re.search(r'INIT="""(.*?)"""',open('e3.py').read(),re.S).group(1);B='http://localhost:8080'
F=lambda n:'data:image/jpeg;base64,'+base64.b64encode(open(f'fr/{n}.jpg','rb').read()).decode()
with sync_playwright() as p:
    b=p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required']);log=[]
    cam=b.new_context(viewport={'width':412,'height':860}).new_page();cam.add_init_script(INIT);k=b.new_context(viewport={'width':390,'height':760},device_scale_factor=2,has_touch=True,is_mobile=True).new_page()
    for g in(cam,k):g.on('pageerror',lambda e:log.append(str(e)[:300]))
    cam.goto(B+'/cam.html');cam.evaluate('d=>__set(d)',F('start'));k.goto(B+'/?k=test');k.wait_for_function("rm.opened&&st.cam.mode==='check'",timeout=40000);k.evaluate("document.querySelector('.rm [data-a=accept]').click()");k.wait_for_function('st.ready&&!rm.opened');k.wait_for_timeout(500)
    k.tap('#settings')
    def hol(i,u):
        k.fill(f'#cc{i}',u);k.tap(f'#ccb{i}');k.wait_for_function(f"$('cco{i}').textContent&&!$('cco{i}').textContent.startsWith('Frage')",timeout=15000);k.wait_for_timeout(200);return k.evaluate(f"[$('cco{i}').innerText,$('n{i}').value]")
    print(hol(0,'gibtsnicht'));print(hol(0,'leer'));print(hol(0,'../x'));print(hol(0,'@anna_test'));k.evaluate("$('cc0').scrollIntoView({block:'center'})");k.screenshot(path='c_set.png')
    k.evaluate("[...document.querySelectorAll('#cco0 button')].find(b=>b.textContent.startsWith('Blitz')).click()");print(k.evaluate("$('cco0').innerText"));k.wait_for_timeout(300);print(cam.evaluate("store.get('players')"))
    k.evaluate("[...document.querySelectorAll('#cco0 button')].find(b=>b.textContent.startsWith('Rapid')).click()");k.fill('#n0','Anna');k.fill('#n1','Ben');print(hol(1,'nurblitz'));k.tap('#form .primary');k.wait_for_function("st.players[0].elo===1043&&st.players[1].elo===1210",timeout=5000);k.wait_for_timeout(300);print(k.evaluate("[...document.querySelectorAll('.meta')].map(m=>m.innerText)"));k.screenshot(path='c_clock.png')
    k.tap('#s1');k.wait_for_timeout(900)
    for n in range(1,5):
        cam.evaluate('d=>__set(d)',F(str(n)));k.wait_for_timeout(250);k.tap('#s%d'%((n+1)%2));k.wait_for_function('n=>st.moves.length>=n',arg=n,timeout=15000)
    k.evaluate("send({t:'over',result:'1-0'})");k.wait_for_function('st.rating',timeout=8000);print(k.evaluate('st.rating'));k.evaluate("send({t:'games'})");k.wait_for_timeout(500);k.screenshot(path='c_list.png');print(k.evaluate("document.querySelector('.rv-elo').innerText"));print('Fehler',log);b.close()
