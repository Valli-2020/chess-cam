timeout 580 python3 sim.py "$(cat a.json)" > ra.txt 2>&1 & 
timeout 580 python3 sim.py "$(cat b.json)" > rb.txt 2>&1 & 
wait $(jobs -p); cat ra.txt rb.txt
