# Alle Tests nacheinander, etwa 10 Minuten. Vorher einmal: bash ../../setup.sh
cd "$(dirname "$0")"
echo "== echte Partie nachspielen (Soll 7/7)"; bash cmp.sh | tail -1
echo "== Brettsuche auf den Fotos"; node n1.js | grep gefunden | cut -c1-60
echo "== zusammengesetzte Partien, Soll 228/228"; bash held.sh 2>&1 | cut -c1-120
echo "== illegale Züge"; bash ill.sh | grep erkannt
python3 -m http.server 8099 >/dev/null 2>&1 & W=$!
bash srv.sh
for t in e3 e5 e6 g1 g2; do echo "== $t"; bash srv.sh; timeout 300 python3 $t.py 2>&1 | grep -E 'richtig|Fehler|EXC|Error|übernommen|Karte|Laptop|nach Umst' | cut -c1-300; done
python3 ccmock.py & M=$!; bash srv.sh http://127.0.0.1:8077/; echo "== e7 (chess.com nachgestellt)"; timeout 200 python3 e7.py 2>&1 | tail -4
kill $W $M; bash srv.sh stop
