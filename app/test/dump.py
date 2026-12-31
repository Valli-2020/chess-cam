import sys,json,base64
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']);pg=b.new_page()
    pg.on('pageerror',lambda e:print('ERR',e));pg.goto('http://localhost:8099/sim.html');pg.wait_for_function('window.ready',timeout=60000)
    a=json.loads(sys.argv[1]);r=pg.evaluate('a=>game(...a)',a);print(r['errs'],pg.evaluate('window.sh'));open('d.png','wb').write(base64.b64decode(pg.evaluate('window.dumped').split(',')[1]))
