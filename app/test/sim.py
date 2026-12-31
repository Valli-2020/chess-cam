import sys,json,base64
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']);pg=b.new_page()
    pg.on('console',lambda m:print('LOG',m.text) if m.type=='error' else 0);pg.on('pageerror',lambda e:print('ERR',e))
    pg.goto('http://localhost:8099/sim.html');pg.wait_for_function('window.ready',timeout=60000)
    for a in json.loads(sys.argv[1]):
        r=pg.evaluate('a=>game(...a)',a);print(json.dumps(r),flush=True)
        if len(sys.argv)>2: open(f'{sys.argv[2]}_{a[1]}_{a[2]}.png','wb').write(base64.b64decode(pg.evaluate('snap()').split(',')[1]))
