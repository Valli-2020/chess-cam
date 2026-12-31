/* Message link between the clock and the camera, relayed by the small web server inside the app.
   Incoming messages arrive as server-sent events, outgoing ones are posted one after the other. */

/* role: 'cam' or 'clock', key: access key from the QR code (the camera needs none).
   onMessage(message) gets every message of the other side.
   onState(n) reports the connection: n >= 0 is the number of connected devices of the other role,
   -1 means the connection is lost, -2 means the server rejected the key.
   Returns { send(message) }. */
function Link(role, key, onMessage, onState) {
  let source;
  let outbox = []; // messages that have not been delivered yet, oldest first
  let sending = false;
  let lastSeen = 0; // time of the last event, 0 until the first one arrives
  const query = '?role=' + role + '&k=' + encodeURIComponent(key || '');

  const open = () => {
    source = new EventSource('/api/events' + query);
    source.onmessage = (e) => {
      lastSeen = Date.now();
      const message = JSON.parse(e.data);
      if (message.t === 'ping') {
        onState(message.peers);
        return;
      }
      onState(1);
      onMessage(message);
    };
    source.onerror = () => {
      onState(-1);
      // The browser reconnects by itself unless the server refused the request
      if (source.readyState === 2) {
        fetch('/api/ok' + query)
          .then((r) => (r.status === 403 ? onState(-2) : setTimeout(open, 1000)))
          .catch(() => setTimeout(open, 1000));
      }
    };
  };

  // The server pings every two seconds. After nine silent seconds the connection is dead, even if the
  // browser has not noticed.
  setInterval(() => {
    if (lastSeen && Date.now() - lastSeen > 9000) {
      lastSeen = Date.now();
      source.close();
      onState(-1);
      open();
    }
  }, 3000);

  /* Delivers the outbox in order and retries until each message went through. */
  async function flush() {
    if (sending) {
      return;
    }
    sending = true;
    while (outbox.length) {
      try {
        const r = await fetch('/api/send' + query, { method: 'POST', body: JSON.stringify(outbox[0]) });
        if (r.status === 403) {
          outbox = [];
          break;
        }
        if (!r.ok) {
          throw 0;
        }
        outbox.shift();
      } catch (e) {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    sending = false;
  }

  open();
  return {
    send(message) {
      // Only the latest view and zoom matter. The first entry may be on its way already, so it stays.
      if (message.t === 'view' || message.t === 'zoom') {
        outbox = outbox.filter((x, i) => i === 0 || x.t !== message.t);
      }
      outbox.push(message);
      flush();
    },
  };
}
