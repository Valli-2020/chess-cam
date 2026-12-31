# Testserver starten (Schlüssel "test", Port 8080, Logs in /tmp/logs). Optional: Adresse einer nachgestellten chess.com-Schnittstelle
cd "$(dirname "$0")/.."; P=/tmp/schachkamera-server.pid
if [ -f $P ]; then kill "$(cat $P)" 2>/dev/null; rm -f $P; sleep 1; fi
[ "$1" = stop ] && exit 0
mkdir -p out /tmp/logs; javac -d out java/de/schachkamera/Server.java 2>&1 | grep -v 'Picked up' 
nohup java -cp out de.schachkamera.Server www /tmp/logs $1 > /tmp/schachkamera-server.log 2>&1 &
echo $! > $P; sleep 3
