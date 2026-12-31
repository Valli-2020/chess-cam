package de.schachkamera;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.zip.*;

/** Mini-Webserver: liefert die Seiten aus und reicht Nachrichten zwischen Uhr und Kamera weiter. */
public class Server {
  public interface Assets { InputStream open(String name) throws IOException; }
  private static class Client {
    final String role; final BlockingQueue<String> q = new LinkedBlockingQueue<>();
    Client(String r) { role = r; }
  }
  private final Assets assets; private final ServerSocket ss; private final String key; private final File logs;
  private final Object lock = new Object(); private byte[] frame; private String view = ""; private long seq, pairAt; private int pairBad;
  public final String code = String.format(Locale.ROOT, "%06d", new java.security.SecureRandom().nextInt(1000000));
     // letztes Kamerabild
  private final List<Client> clients = new CopyOnWriteArrayList<>();
  private final ExecutorService pool = Executors.newCachedThreadPool();
  public final int port;

  public Server(Assets a, int first, String k, File logDir) throws IOException {
    assets = a; key = k; logs = logDir; ServerSocket s = null; int p = first;
    for (; p < first + 20; p++) try { s = new ServerSocket(); s.setReuseAddress(true); s.bind(new InetSocketAddress(p)); break; } catch (IOException e) { s = null; }
    if (s == null) throw new IOException("Kein freier Port");
    ss = s; port = p;
    Thread t = new Thread(() -> { while (!ss.isClosed()) try { Socket c = ss.accept(); pool.execute(() -> handle(c)); } catch (IOException e) { /* beendet */ } });
    t.setDaemon(true); t.start();
  }
  public void stop() { try { ss.close(); } catch (IOException e) { } pool.shutdownNow(); }

  private static String line(InputStream in) throws IOException {
    ByteArrayOutputStream b = new ByteArrayOutputStream(); int c;
    while ((c = in.read()) >= 0 && c != '\n') { if (c != '\r') b.write(c); if (b.size() > 8192) throw new IOException("Zeile zu lang"); }
    if (c < 0 && b.size() == 0) return null;
    return b.toString("UTF-8");
  }
  private void handle(Socket s) {
    try (Socket c = s) {
      c.setTcpNoDelay(true); c.setSoTimeout(30000);
      InputStream in = new BufferedInputStream(c.getInputStream()); OutputStream out = new BufferedOutputStream(c.getOutputStream());
      while (true) {
        String req = line(in); if (req == null) return; if (req.isEmpty()) continue;
        String[] r = req.split(" "); if (r.length < 2) return;
        int len = 0; String h, origin = null, host = null, xview = "";
        while ((h = line(in)) != null && !h.isEmpty()) {
          String l = h.toLowerCase(Locale.ROOT);
          if (l.startsWith("content-length:")) len = Integer.parseInt(l.substring(15).trim());
          if (l.startsWith("origin:")) origin = l.substring(7).trim();
          if (l.startsWith("x-view:")) xview = h.substring(7).trim();
          if (l.startsWith("host:")) host = l.substring(5).trim();
        }
        if (len < 0 || len > 1 << 20) return;
        byte[] body = new byte[len]; int n = 0; while (n < len) { int k = in.read(body, n, len - n); if (k < 0) return; n += k; }
        String path = r[1], query = ""; int qi = path.indexOf('?'); if (qi >= 0) { query = path.substring(qi + 1); path = path.substring(0, qi); }
        String role = query.contains("role=cam") ? "cam" : "clock";
        if (path.equals("/api/pair")) {   // Zahlencode gegen Schlüssel tauschen; höchstens 6 Fehlversuche je Minute
          int res; synchronized (lock) { long now = System.currentTimeMillis(); if (now - pairAt > 60000) { pairAt = now; pairBad = 0; }
            if (pairBad >= 6) res = 429; else if (code.equals(param(query, "c"))) res = 200; else { pairBad++; res = 403; } }
          reply(out, res, "text/plain", res == 200 ? key.getBytes() : new byte[0]); continue;
        }
        if (path.startsWith("/api/")) {   // Kamera nur auf diesem Gerät, Uhr nur mit Schlüssel aus dem QR-Code
          boolean ok = role.equals("cam") ? c.getInetAddress().isLoopbackAddress() : ("&" + query + "&").contains("&k=" + key + "&");
          if (!ok) { reply(out, 403, "text/plain", new byte[0]); continue; }
        }
        if (path.equals("/api/chesscom") && role.equals("cam")) { chessCom(out, param(query, "u")); continue; }
        if (path.equals("/api/ok")) { reply(out, 200, "text/plain", new byte[0]); continue; }
        if (path.equals("/api/log")) {
          String g = param(query, "g"), f = param(query, "f");
          if (!g.matches("[0-9]{6,16}")) { reply(out, 404, "text/plain", new byte[0]); continue; }
          if (role.equals("cam")) {
            if (r[0].equals("POST") && f.matches("[A-Za-z0-9._-]{1,40}")) writeLog(g, f, body, param(query, "a").equals("1"));
            reply(out, 200, "text/plain", new byte[0]); continue;
          }
          byte[] z = zip(g);
          if (z == null) { reply(out, 404, "text/plain; charset=utf-8", "Kein Log zu dieser Partie vorhanden.".getBytes("UTF-8")); continue; }
          out.write(("HTTP/1.1 200 OK\r\nContent-Type: application/zip\r\nContent-Disposition: attachment; filename=\"" + logName(g) + "\"\r\nContent-Length: " + z.length + "\r\nCache-Control: no-store\r\n\r\n").getBytes()); out.write(z); out.flush(); continue;
        }
        if (path.equals("/api/frame")) {
          if (role.equals("cam")) { synchronized (lock) { frame = body; view = xview; seq++; lock.notifyAll(); } reply(out, 200, "text/plain", new byte[0]); continue; }
          long have = 0; for (String p : query.split("&")) if (p.startsWith("n=")) have = Long.parseLong(p.substring(2));
          byte[] f; String w; long sq;
          synchronized (lock) { long end = System.currentTimeMillis() + 4000, rest; while ((frame == null || seq == have) && (rest = end - System.currentTimeMillis()) > 0) lock.wait(rest); f = seq == have ? null : frame; w = view; sq = seq; }
          if (f == null) reply(out, 204, "text/plain", new byte[0]);
          else { out.write(("HTTP/1.1 200 OK\r\nContent-Type: image/jpeg\r\nContent-Length: " + f.length + "\r\nX-View: " + w + "\r\nX-Seq: " + sq + "\r\nCache-Control: no-store\r\n\r\n").getBytes()); out.write(f); out.flush(); }
          continue;
        }
        if (path.equals("/api/events")) { events(c, out, role); return; }
        if (path.equals("/api/send") && r[0].equals("POST")) {
          if (origin != null && host != null && !origin.equals("http://" + host)) { reply(out, 403, "text/plain", new byte[0]); continue; }
          String m = new String(body, StandardCharsets.UTF_8).replace("\n", " ").replace("\r", " ");
          for (Client k : clients) if (!k.role.equals(role)) k.q.add(m);
          reply(out, 200, "text/plain", "ok".getBytes()); continue;
        }
        if (path.equals("/api/urls") && role.equals("cam")) { reply(out, 200, "application/json", urls().getBytes()); continue; }
        String name = path.equals("/") ? "index.html" : path.substring(1);
        if (name.contains("..") || name.startsWith("/")) { reply(out, 404, "text/plain", new byte[0]); continue; }
        try (InputStream f = assets.open(name)) {
          ByteArrayOutputStream b = new ByteArrayOutputStream(); byte[] buf = new byte[65536]; int k; while ((k = f.read(buf)) > 0) b.write(buf, 0, k);
          reply(out, 200, type(name), b.toByteArray());
        } catch (IOException e) { reply(out, 404, "text/plain", new byte[0]); }
      }
    } catch (Exception e) { /* Verbindung beendet */ }
  }
  static String chessBase = "https://api.chess.com/pub/player/";   // im Test austauschbar
  /** Öffentliche Wertungen eines chess.com-Spielers; ohne Anmeldung, nur lesend. */
  private void chessCom(OutputStream out, String user) throws IOException {
    if (!user.matches("[A-Za-z0-9_-]{2,30}")) { reply(out, 404, "application/json", "{}".getBytes()); return; }
    HttpURLConnection h = null; int code = 502; byte[] b = "{}".getBytes();
    try {
      h = (HttpURLConnection) new URL(chessBase + user.toLowerCase(Locale.ROOT) + "/stats").openConnection();
      h.setConnectTimeout(8000); h.setReadTimeout(10000); h.setRequestProperty("User-Agent", "Schachkamera/4.1 (username: " + user + ")"); h.setRequestProperty("Accept", "application/json");
      int c = h.getResponseCode(); if (c == 200) try (InputStream i = h.getInputStream()) { ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] buf = new byte[8192]; int k; while ((k = i.read(buf)) > 0 && o.size() < 500000) o.write(buf, 0, k); b = o.toByteArray(); code = 200; }
      else code = c == 404 || c == 410 ? 404 : c == 429 ? 429 : 502;
    } catch (IOException e) { code = 503; } finally { if (h != null) h.disconnect(); }
    reply(out, code, "application/json; charset=utf-8", b);
  }
  private static String param(String q, String n) { for (String p : q.split("&")) if (p.startsWith(n + "=")) return p.substring(n.length() + 1); return ""; }
  public static String logName(String g) { return "schach-log-" + new java.text.SimpleDateFormat("yyyy-MM-dd-HHmm", Locale.ROOT).format(new Date(Long.parseLong(g))) + ".zip"; }
  private synchronized void writeLog(String g, String f, byte[] b, boolean append) throws IOException {
    File d = new File(logs, g);
    if (!d.isDirectory()) { d.mkdirs(); File[] all = logs.listFiles(); if (all != null && all.length > 30) { Arrays.sort(all, (x, y) -> x.getName().compareTo(y.getName())); for (int i = 0; i < all.length - 30; i++) { File[] in = all[i].listFiles(); if (in != null) for (File x : in) x.delete(); all[i].delete(); } } }
    try (FileOutputStream o = new FileOutputStream(new File(d, f), append)) { o.write(b); }
  }
  /** Log einer Partie als ZIP; null, wenn es keins gibt. */
  public synchronized byte[] zip(String g) throws IOException {
    File[] in = g.matches("[0-9]{6,16}") ? new File(logs, g).listFiles() : null; if (in == null || in.length == 0) return null;
    Arrays.sort(in, (x, y) -> x.getName().compareTo(y.getName()));
    ByteArrayOutputStream b = new ByteArrayOutputStream();
    try (ZipOutputStream z = new ZipOutputStream(b)) { byte[] buf = new byte[65536];
      for (File f : in) { z.putNextEntry(new ZipEntry(f.getName())); try (InputStream s = new FileInputStream(f)) { int k; while ((k = s.read(buf)) > 0) z.write(buf, 0, k); } z.closeEntry(); } }
    return b.toByteArray();
  }
  private void events(Socket c, OutputStream out, String role) throws IOException, InterruptedException {
    Client me = new Client(role); clients.add(me);
    try {
      out.write("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n".getBytes()); out.flush();
      for (Client k : clients) if (!k.role.equals(role)) k.q.add("{\"t\":\"hello\"}");
      me.q.add(ping(role));
      long last = System.nanoTime();
      while (true) {
        String m = me.q.poll(1, TimeUnit.SECONDS);
        if (System.nanoTime() - last > 2_000_000_000L) { me.q.add(ping(role)); last = System.nanoTime(); }
        if (m == null) continue;
        out.write(("data: " + m + "\n\n").getBytes(StandardCharsets.UTF_8)); out.flush();
      }
    } finally { clients.remove(me); }
  }
  private String ping(String role) { int n = 0; for (Client k : clients) if (!k.role.equals(role)) n++; return "{\"t\":\"ping\",\"peers\":" + n + "}"; }
  private static void reply(OutputStream out, int code, String type, byte[] b) throws IOException {
    out.write(("HTTP/1.1 " + code + (code == 200 ? " OK" : " Fehler") + "\r\nContent-Type: " + type + "\r\nContent-Length: " + b.length + "\r\nCache-Control: no-cache\r\n\r\n").getBytes());
    out.write(b); out.flush();
  }
  private static String type(String n) {
    return n.endsWith(".html") ? "text/html; charset=utf-8" : n.endsWith(".js") ? "text/javascript; charset=utf-8" : n.endsWith(".css") ? "text/css; charset=utf-8" : n.endsWith(".wasm") ? "application/wasm" : n.endsWith(".png") ? "image/png" : "application/octet-stream";
  }
  /** Adressen, unter denen die Uhr erreichbar ist; WLAN und Hotspot zuerst. */
  private String urls() {
    List<String> a = new ArrayList<>();
    try { for (NetworkInterface i : Collections.list(NetworkInterface.getNetworkInterfaces())) {
      if (!i.isUp() || i.isLoopback()) continue; String n = i.getName();
      boolean lan = n.startsWith("wlan") || n.startsWith("swlan") || n.startsWith("ap") || n.startsWith("softap");
      for (InetAddress x : Collections.list(i.getInetAddresses())) if (x instanceof Inet4Address && x.isSiteLocalAddress()) {
        if (n.startsWith("rmnet") || n.startsWith("ccmni") || n.startsWith("tun")) continue;
        a.add(lan ? 0 : a.size(), "\"http://" + x.getHostAddress() + ":" + port + "/?k=" + key + "\"");
      } } } catch (SocketException e) { }
    return "{\"u\":[" + String.join(",", a) + "],\"c\":\"" + code + "\"}";
  }
  public static void main(String[] a) throws Exception { if (a.length > 2) chessBase = a[2]; Server s = new Server(n -> new FileInputStream(new File(a[0], n)), 8080, "test", new File(a[1])); System.out.println("Port " + s.port); Thread.currentThread().join(); }
}
