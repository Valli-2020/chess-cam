import json
from playwright.sync_api import sync_playwright
B='http://localhost:8080'
G="""[{date:1798700000000,moves:['e4','e5','Bc4','Na6','Qh5','b5','Qxf7#'].map(s=>({san:s,sure:true,clk:null})),analysis:{},result:'1-0',why:'Matt',names:['Anna','Ben'],bot:null,rating:null,players:[{name:'Anna',elo:1000},{name:'Ben',elo:1000}]},
{date:1798600000000,moves:['d4','d5','c4'].map(s=>({san:s,sure:true,clk:290000})),analysis:{},result:'*',why:'',names:['',''],bot:null,rating:null,players:[{name:'Weiß',elo:null},{name:'Schwarz',elo:null}]}]"""
top="document.elementFromPoint(200,300).closest('.rv').className"
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required']);log=[]
    def pg(n,**k):
        g=b.new_context(accept_downloads=True,**k).new_page();g.on('pageerror',lambda e:log.append((n,str(e)[:300])));g.on('console',lambda m:log.append((n,m.text[:200])) if m.type=='error' else 0);return g
    g=pg('cam',viewport={'width':412,'height':860})
    g.add_init_script("window.__app=[];window.App={share:t=>__app.push(['share',t]),saveText:(n,t)=>{__app.push(['save',n,t]);return 'Gespeichert unter Downloads: '+n},saveLog:()=>'ok',dim(){}}")
    g.goto(B+'/cam.html');g.evaluate("store.set('games',%s)"%G);g.wait_for_timeout(1500)
    c=g.evaluate('code');g.screenshot(path='h_qr.png')
    g.click('text=Frühere Partien');g.wait_for_timeout(300);g.screenshot(path='h_list.png')
    g.click('text=Alle Partien als PGN');print('Export alle',g.evaluate("[__app.at(-1)[1],(__app.at(-1)[2].match(/\\[Event /g)||[]).length]"))
    g.click('.rv-games button >> text=1-0');g.wait_for_timeout(500);print('oben liegt:',g.evaluate(top));g.screenshot(path='h_run.png')
    g.wait_for_function("store.get('games')[0].analysis&&Object.keys(store.get('games').find(x=>x.date===1798700000000).analysis).length>=8",timeout=40000);g.wait_for_timeout(300)
    for _ in range(5):g.click('.rv [data-a=next]')
    g.screenshot(path='h_done.png');print(g.evaluate("document.querySelector('.rv-info').innerText"),'|',g.evaluate("document.querySelector('.rv-mat').innerText.replace(/\\n/g,' ')"))
    g.click('[data-a=copy]');g.click('[data-a=file]');print('teilen',g.evaluate("[__app.at(-2)[0],__app.at(-2)[1].includes('%eval'),__app.at(-1)[1]]"),g.evaluate("document.querySelector('.rv-info').innerText.split('\\n').at(-1)"))
    print('zurück:',g.evaluate("[goBack(),document.elementFromPoint(200,300).closest('.rv')?.className,goBack(),!!document.querySelector('.gl'),goBack()]"))
    # zweites Gerät ohne Schlüssel: Laptop, Tablet, Handy
    for n,w,h,t in(('laptop',1366,768,False),('tablet',820,1180,True),('quer',844,390,True),('android',360,740,True)):
        k=pg(n,viewport={'width':w,'height':h},has_touch=t);k.goto(B+'/');k.wait_for_function("$('pair').open",timeout=9000)
        if n=='laptop':
            k.fill('#pc','000000' if c!='000000' else '111111');k.press('#pc','Enter');k.wait_for_timeout(400);print('falscher Code:',k.inner_text('#pe'))
        k.screenshot(path=f'h_{n}_pair.png');k.fill('#pc',c[:3]+' '+c[3:]);k.press('#pc','Enter');k.wait_for_function("peers>0",timeout=9000);k.wait_for_timeout(700);k.screenshot(path=f'h_{n}_rm.png')
        k.evaluate("rm.opened&&document.querySelector('.rm [data-a=skip],.rm [data-a=close]')?.click()");k.wait_for_timeout(300);k.screenshot(path=f'h_{n}_clock.png')
        k.evaluate("send({t:'games'})");k.wait_for_selector('.gl .rv-games button');k.click('.rv-games button >> text=offen' if n=='laptop' else '.rv-games button >> text=1-0');k.wait_for_timeout(500)
        if n=='laptop':
            k.wait_for_function("!document.querySelector('.rv-info').innerText.includes('Analyse läuft')",timeout=20000);print('Laptop-Analyse live fertig')
            with k.expect_download() as d:k.click('[data-a=file]')
            print('Download',d.value.suggested_filename,len(open(d.value.path()).read()))
        k.click('.rv [data-a=last]');print(n,'oben:',k.evaluate("document.elementFromPoint(innerWidth/2,innerHeight/2).closest('.rv')?.className"),'quer-Überlauf',k.evaluate("document.documentElement.scrollWidth-innerWidth"));k.screenshot(path=f'h_{n}_rv.png');k.close()
    st=[g.evaluate("fetch('/api/pair?c=x').then(r=>r.status)") for _ in range(7)];print('Fehlversuche',st)
    print('Fehler',[l for l in log if '403' not in l[1] and '429' not in l[1]]);b.close()
