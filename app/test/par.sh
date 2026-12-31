cd "$(dirname "$0")"; run(){ ONLY="$1 $2" timeout 280 node semi.js > /tmp/s_$1_$2.txt 2>&1; }; rm -f /tmp/s_*.txt
(run normal opera; run weit kurz; run blitz opera)& (run normal kurz; run weit opera; run blitz kurz)& wait; cat /tmp/s_*.txt | cut -c1-${1:-230}
