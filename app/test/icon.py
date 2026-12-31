from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch();g=b.new_page(viewport={'width':432,'height':432})
    g.set_content('''<body style="margin:0;background:#cdb27c"><svg viewBox="0 0 108 108" width=432 height=432><path fill="#7d4b35" d="M0 0h54v54H0zM54 54h54v54H54z"/><circle cx="54" cy="54" r="34" fill="#0f0f10"/><g transform="translate(26 26) scale(1.24)" fill="#f3e2b8"><path d="M14 38h18c1-12-1-24-13-27l-2-4-2 6c-4 3-6 7-7 12l4 3 6-4c0 5-5 7-4 14z"/></g></svg>''')
    g.screenshot(path='../res/drawable-xxhdpi/icon.png');b.close()
