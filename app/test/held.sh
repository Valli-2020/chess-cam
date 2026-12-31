cd "$(dirname "$0")"; export ZUF=1; rm -f /tmp/h_*.txt
(ONLY="normal zufall" SEEDS=31,32,33 timeout 280 node semi.js > /tmp/h_n.txt 2>&1)& (ONLY="weit zufall" SEEDS=34 timeout 280 node semi.js > /tmp/h_w.txt 2>&1; ONLY="blitz zufall" SEEDS=35,36 timeout 200 node semi.js > /tmp/h_b.txt 2>&1)& wait; cat /tmp/h_*.txt | cut -c1-240
