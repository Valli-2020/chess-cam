import re,base64,json,time
from playwright.sync_api import sync_playwright
INIT=re.search(r'INIT="""(.*?)"""',open('e3.py').read(),re.S).group(1);B='http://localhost:8080'
F=lambda n:'data:image/jpeg;base64,'+base64.b64encode(open(f'fr/{n}.jpg','rb').read()).decode()
with sync_playwright() as p:
    b=p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required']);log=[]
    cam=b.new_context(viewport={'width':412,'height':860}).new_page();cam.add_init_script(INIT);k=b.new_context(viewport={'width':390,'height':760},device_scale_factor=2,has_touch=True,is_mobile=True).new_page()
    for n,g in(('cam',cam),('uhr',k)):
        g.on('console',lambda m,n=n:log.append((n,m.text[:200])) if m.type=='error' else 0);g.on('pageerror',lambda e,n=n:log.append((n,'EXC',str(e)[:300])))
    cam.goto(B+'/cam.html');cam.evaluate('d=>__set(d)',F('start'));k.goto(B+'/?k=test');k.wait_for_function("rm.opened&&st.cam.mode==='check'",timeout=40000)
    k.evaluate("document.querySelector('.rm [data-a=accept]').click()");k.wait_for_function('st.ready&&!rm.opened',timeout=9000);k.wait_for_timeout(800)
    k.tap('#settings');k.select_option('#foe','1');k.evaluate("$('elo').value=800;$('elo').oninput()");k.fill('#n0','Anna');k.wait_for_timeout(200);k.screenshot(path='b_set.png');k.tap('#form .primary');k.wait_for_function('st.bot&&st.bot.elo===800',timeout=5000);print('Spieler',k.evaluate('st.players'))
    cam.evaluate("(()=>{const S={1:'e7e5',3:'b8c6',5:'a7a6',7:'d7c6',9:'c8g4',11:'d8d7',13:'e8c8'};window.__wp=weakPick;weakPick=(L,e,f)=>{window.__L=L.length;return S[game.moves.length]}})()")
    k.wait_for_timeout(1200);k.tap('#s1');k.wait_for_timeout(1000)
    L=lambda:[x['san']+('' if x['sure'] else '?') for x in cam.evaluate('game.moves')]
    def human(n):
        cam.evaluate('d=>__set(d)',F(str(n)));cam.wait_for_timeout(250);t=time.time();k.tap('#s0');k.wait_for_function('bp.opened',timeout=20000);return round(time.time()-t,1)
    print('Mensch e4, Bot-Antwort nach',human(1),'s');k.wait_for_timeout(300);print(k.evaluate("[document.querySelector('.bp h3').textContent,document.querySelector('.bp ol').innerText,running,rem.map(Math.round)]"));k.screenshot(path='b_move.png')
    done=lambda:k.evaluate("document.querySelector('.bp .pri').click()")
    cam.evaluate('d=>__set(d)',F('ill'));k.wait_for_timeout(300);done();k.wait_for_function("$('ill').open",timeout=15000);print(k.evaluate("[$('ill-t').textContent,$('ill-m').textContent,$('ill-w').textContent,running]"));k.screenshot(path='b_wrong.png')
    cam.evaluate('d=>__set(d)',F('zurueck'));k.tap('#ill-u');k.wait_for_function('bp.opened',timeout=9000);print('Bot-Karte wieder da',L(),k.evaluate('[active,moves]'))
    n=2
    while True:
        cam.evaluate('d=>__set(d)',F(str(n)));k.wait_for_timeout(300);done();k.wait_for_function('n=>st.moves.length>=n&&st.moves[n-1].sure',arg=n,timeout=20000);n+=1
        if n>14:break
        t=human(n);k.wait_for_timeout(200);print(n,k.evaluate("document.querySelector('.bp h3').textContent+' | '+document.querySelector('.bp ol').innerText.replace(/\\n/g,' ')"),t,'s');
        if n in(7,13):k.screenshot(path=f'b_{n}.png')
        n+=1
    print(L(),k.evaluate('[active,running,moves,rem.map(Math.round)]'),'MultiPV-Zeilen',cam.evaluate('__L'))
    k.evaluate("st.moves.at(-1).sure=false;active=1;moves=[8,7];running=false;st.moves=st.moves.concat([{san:'d4',sure:false}]);bp.hide();botStep()");k.wait_for_timeout(300);k.screenshot(path='b_ask.png');k.evaluate("active=0;moves=[7,7];bp.hide()")
    k.evaluate("send({t:'over',result:'1-0'})");cam.wait_for_function('Object.keys(game.analysis).length>=15',timeout=60000);k.wait_for_timeout(800);k.tap('#game');k.wait_for_timeout(500);k.screenshot(path='b_end.png');print(k.evaluate("[document.querySelector('.rv-perf').innerText,st.rating,st.players]"));print(k.evaluate('pgn(st)')[:330])
    k.evaluate("rv.opened&&document.querySelector('.rv [data-a=close]').click()");k.evaluate("send({t:'games'})");k.wait_for_timeout(500);k.screenshot(path='b_games.png');k.evaluate("document.querySelector('.rv-games').parentElement.remove()")
    # Bot spielt Weiß, echte Stärkeregelung bei verschiedenen Elo
    cam.evaluate('weakPick=__wp;0');cam.evaluate('d=>__set(d)',F('start2'))
    for e in(400,1000,1300,1500,2500):
        if e>400:k.evaluate("document.querySelector('.bp .x').click()");k.wait_for_timeout(200);print('Leiste:',k.evaluate("[bp.opened,$('msg').textContent]"),end=' ')
        k.tap('#settings');k.select_option('#foe','0');k.evaluate(f"$('elo').value={e};$('elo').oninput()");k.tap('#form .primary');k.wait_for_function(f'st.bot&&st.bot.elo==={e}&&!st.moves.length',timeout=5000);k.wait_for_timeout(300);t=time.time();k.tap('#s0');k.wait_for_function('bp.opened',timeout=20000);print('Bot',e,'beginnt mit',k.evaluate('st.bot.move.san'),round(time.time()-t,1),'s')
    k.screenshot(path='b_white.png');print('Fehler',log);b.close()
