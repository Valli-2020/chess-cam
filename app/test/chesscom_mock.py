"""Stand-in for the public chess.com interface, for test_chesscom.py.

Answers http://127.0.0.1:8077/<user>/stats for a few made-up users. Like the real service it wants to
know who is asking, so requests without ChessCam in the User-Agent get no data.
"""

import http.server
import json

PORT = 8077


def rating(value, deviation):
    """The part of a chess.com rating that matters here, in the original format."""
    return {"last": {"rating": value, "date": 1, "rd": deviation}}


STATS = {
    "anna_test": {"chess_rapid": rating(1043, 50), "chess_blitz": rating(880, 60), "tactics": {}},
    "empty": {"tactics": {}},
    "blitzonly": {"chess_blitz": rating(1210, 60)},
}


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        user = self.path.split("/")[1]
        known = user in STATS and "ChessCam" in self.headers.get("User-Agent", "")
        answer = STATS[user] if known else {"code": 0, "message": "not found"}
        self.send_response(200 if known else 404)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(answer).encode())

    def log_message(self, *args):
        """Keep the test output free of access logs."""


if __name__ == "__main__":
    http.server.HTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
