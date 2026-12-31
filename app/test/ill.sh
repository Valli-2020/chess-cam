cd "$(dirname "$0")"; (ILL=1 timeout 290 node semi.js > /tmp/i1.txt 2>&1)& (ILL=2 SEEDS=53,54 timeout 290 node semi.js > /tmp/i2.txt 2>&1)& wait; cat /tmp/i1.txt /tmp/i2.txt | cut -c1-400
