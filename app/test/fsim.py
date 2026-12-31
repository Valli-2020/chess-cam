import json
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']);g=b.new_page();g.on('pageerror',lambda e:print('ERR',e))
    g.goto('http://localhost:8099/sim.html');g.wait_for_function('window.ready',timeout=60000)
    for a in [(80,0,1,1,0),(60,-90,1,2,0),(50,0,1,3,0),(45,-45,1,4,0),(35,0,1,5,0),(60,20,1.5,6,0),(60,0,2.2,7,0),(45,-90,2.2,8,0),(60,0,1,9,30),(50,-90,1,10,50),(75,45,1.3,11,20),(55,180,1.5,12,40)]:
        print(json.dumps(g.evaluate('a=>finder(...a)',list(a))))
