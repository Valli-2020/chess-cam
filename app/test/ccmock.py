import http.server,json
D={'anna_test':{"chess_rapid":{"last":{"rating":1043,"date":1,"rd":50}},"chess_blitz":{"last":{"rating":880,"date":1,"rd":60}},"tactics":{}},'leer':{"tactics":{}},'nurblitz':{"chess_blitz":{"last":{"rating":1210,"date":1,"rd":60}}}}
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(s):
        u=s.path.split('/')[1];ok=u in D and 'Schachkamera' in s.headers.get('User-Agent','');b=json.dumps(D[u] if ok else {"code":0,"message":"not found"}).encode();s.send_response(200 if ok else 404);s.end_headers();s.wfile.write(b)
    def log_message(s,*a):pass
http.server.HTTPServer(('127.0.0.1',8077),H).serve_forever()
