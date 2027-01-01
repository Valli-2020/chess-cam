/*
 * ChessCam - recognizes the moves on a real chess board
 * Copyright (C) 2026 Valentin (Valli-2020)
 * SPDX-License-Identifier: GPL-3.0-only
 */
package io.github.valli2020.chesscam;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * Minimal HTTP server without any dependencies. It delivers the web pages and passes messages between
 * the two devices.
 *
 * <p>There are two roles. {@code cam} is the camera page and only accepted from this device itself.
 * {@code clock} is the second device and needs the key from the QR code.
 *
 * <p>The class does not use Android, so it also runs on a PC, see {@link #main}.
 */
public class Server {

  /** Where the web pages come from: the app's assets on Android, a folder in tests. */
  public interface Assets {
    InputStream open(String name) throws IOException;
  }

  /** One open event stream. */
  private static class Client {
    final String role;
    final BlockingQueue<String> messages = new LinkedBlockingQueue<>();

    Client(String role) {
      this.role = role;
    }
  }

  /** The parts of an HTTP request that matter here. */
  private static class Request {
    String method;
    String path;
    String query = "";
    String role;
    String origin;
    String host;
    String view = "";
    String knownTag = "";
    byte[] body;
  }

  private static final String CAM = "cam";
  private static final String CLOCK = "clock";
  private static final String TEXT = "text/plain";
  private static final String JSON = "application/json";
  private static final byte[] EMPTY = new byte[0];

  private static final int MAX_LINE = 8192;
  private static final int MAX_BODY = 1 << 20;

  /** For the camera page: the list of past games alone can have several megabytes. */
  private static final int MAX_LOCAL_BODY = 1 << 24;

  private static final int MAX_LOGS = 30;
  private static final int MAX_WRONG_CODES_PER_MINUTE = 6;
  private static final String GAME_ID = "[0-9]{6,16}";

  /** Public chess.com interface; tests replace it with a local one. */
  static String chessComBase = "https://api.chess.com/pub/player/";

  /** Six-digit code for devices that cannot scan the QR code. New on every start. */
  public final String code = String.format(Locale.ROOT, "%06d", new SecureRandom().nextInt(1000000));

  public final int port;

  private final Assets assets;
  private final ServerSocket socket;
  private final String key;
  private final File logs;
  private final List<Client> clients = new CopyOnWriteArrayList<>();
  private final ExecutorService pool = Executors.newCachedThreadPool();

  /** Guards the live view picture and the counter for wrong pairing codes. */
  private final Object lock = new Object();

  private byte[] frame;
  private String frameView = "";
  private long frameNumber;
  private long wrongCodesSince;
  private int wrongCodes;

  /**
   * Starts the server.
   *
   * @param assets source of the web pages
   * @param firstPort preferred port; the next free one is used if it is taken
   * @param key secret the second device has to send with every request
   * @param logs folder for the game logs
   */
  public Server(Assets assets, int firstPort, String key, File logs) throws IOException {
    this.assets = assets;
    this.key = key;
    this.logs = logs;
    socket = bind(firstPort);
    port = socket.getLocalPort();
    Thread acceptor = new Thread(this::acceptConnections);
    acceptor.setDaemon(true);
    acceptor.start();
  }

  private static ServerSocket bind(int firstPort) throws IOException {
    for (int port = firstPort; port < firstPort + 20; port++) {
      ServerSocket candidate = new ServerSocket();
      try {
        candidate.setReuseAddress(true);
        candidate.bind(new InetSocketAddress(port));
        return candidate;
      } catch (IOException e) {
        candidate.close();
      }
    }
    throw new IOException("No free port");
  }

  private void acceptConnections() {
    while (!socket.isClosed()) {
      try {
        Socket connection = socket.accept();
        pool.execute(() -> serve(connection));
      } catch (IOException e) {
        // Socket closed: the loop ends.
      }
    }
  }

  public void stop() {
    try {
      socket.close();
    } catch (IOException e) {
      // Nothing left to close.
    }
    pool.shutdownNow();
  }

  // ---------- Requests ----------

  /** Answers all requests of one connection, one after another. */
  private void serve(Socket socketToServe) {
    try (Socket connection = socketToServe) {
      connection.setTcpNoDelay(true);
      connection.setSoTimeout(30000);
      int maxBody = connection.getInetAddress().isLoopbackAddress() ? MAX_LOCAL_BODY : MAX_BODY;
      InputStream in = new BufferedInputStream(connection.getInputStream());
      OutputStream out = new BufferedOutputStream(connection.getOutputStream());
      Request request;
      while ((request = readRequest(in, maxBody)) != null) {
        if (request.path.equals("/api/events") && allowed(request, connection)) {
          streamEvents(out, request.role);
          return;
        }
        answer(request, connection, out);
      }
    } catch (Exception e) {
      // The other side is gone. It reconnects by itself.
    }
  }

  /** Reads the next request; null at the end of the connection or if it is malformed. */
  private static Request readRequest(InputStream in, int maxBody) throws IOException {
    String first;
    do {
      first = readLine(in);
      if (first == null) {
        return null;
      }
    } while (first.isEmpty());
    String[] parts = first.split(" ");
    if (parts.length < 2) {
      return null;
    }
    Request request = new Request();
    request.method = parts[0];
    int length = 0;
    String line;
    while ((line = readLine(in)) != null && !line.isEmpty()) {
      int colon = line.indexOf(':');
      if (colon < 0) {
        continue;
      }
      String value = line.substring(colon + 1).trim();
      switch (line.substring(0, colon).toLowerCase(Locale.ROOT)) {
        case "content-length":
          length = Integer.parseInt(value);
          break;
        case "origin":
          request.origin = value.toLowerCase(Locale.ROOT);
          break;
        case "host":
          request.host = value.toLowerCase(Locale.ROOT);
          break;
        case "x-view":
          request.view = value;
          break;
        case "if-none-match":
          request.knownTag = value;
          break;
        default:
          break;
      }
    }
    if (length < 0 || length > maxBody) {
      return null;
    }
    request.body = new byte[length];
    int read = 0;
    while (read < length) {
      int n = in.read(request.body, read, length - read);
      if (n < 0) {
        return null;
      }
      read += n;
    }
    request.path = parts[1];
    int question = request.path.indexOf('?');
    if (question >= 0) {
      request.query = request.path.substring(question + 1);
      request.path = request.path.substring(0, question);
    }
    request.role = request.query.contains("role=cam") ? CAM : CLOCK;
    return request;
  }

  private static String readLine(InputStream in) throws IOException {
    ByteArrayOutputStream line = new ByteArrayOutputStream();
    int c;
    while ((c = in.read()) >= 0 && c != '\n') {
      if (c != '\r') {
        line.write(c);
      }
      if (line.size() > MAX_LINE) {
        throw new IOException("Line too long");
      }
    }
    return c < 0 && line.size() == 0 ? null : line.toString("UTF-8");
  }

  /** The camera role is limited to this device, the clock role needs the key from the QR code. */
  private boolean allowed(Request request, Socket connection) {
    if (request.role.equals(CAM)) {
      return connection.getInetAddress().isLoopbackAddress();
    }
    return ("&" + request.query + "&").contains("&k=" + key + "&");
  }

  private void answer(Request request, Socket connection, OutputStream out) throws Exception {
    boolean cam = request.role.equals(CAM);
    if (request.path.equals("/api/pair")) {
      pair(request, out);
      return;
    }
    if (!request.path.startsWith("/api/")) {
      sendPage(request, out);
      return;
    }
    if (!allowed(request, connection)) {
      reply(out, 403, TEXT, EMPTY);
      return;
    }
    switch (request.path) {
      case "/api/ok":
        reply(out, 200, TEXT, EMPTY);
        break;
      case "/api/send":
        forward(request, out);
        break;
      case "/api/frame":
        if (cam) {
          storeFrame(request, out);
        } else {
          sendFrame(request, out);
        }
        break;
      case "/api/log":
        if (cam) {
          storeLog(request, out);
        } else {
          sendLog(request, out);
        }
        break;
      case "/api/urls":
        reply(out, cam ? 200 : 404, JSON, cam ? addresses().getBytes() : EMPTY);
        break;
      case "/api/chesscom":
        if (cam) {
          chessCom(param(request.query, "u"), out);
        } else {
          reply(out, 404, TEXT, EMPTY);
        }
        break;
      default:
        reply(out, 404, TEXT, EMPTY);
    }
  }

  /** Swaps the six-digit code for the key. Slows down guessing. */
  private void pair(Request request, OutputStream out) throws IOException {
    int status;
    synchronized (lock) {
      long now = System.currentTimeMillis();
      if (now - wrongCodesSince > 60000) {
        wrongCodesSince = now;
        wrongCodes = 0;
      }
      if (wrongCodes >= MAX_WRONG_CODES_PER_MINUTE) {
        status = 429;
      } else if (code.equals(param(request.query, "c"))) {
        status = 200;
      } else {
        wrongCodes++;
        status = 403;
      }
    }
    reply(out, status, TEXT, status == 200 ? key.getBytes() : EMPTY);
  }

  /** Sends a file of the web pages, unless the browser already has exactly this one from an earlier visit. */
  private void sendPage(Request request, OutputStream out) throws IOException {
    String name = request.path.equals("/") ? "index.html" : request.path.substring(1);
    if (name.contains("..") || name.startsWith("/")) {
      reply(out, 404, TEXT, EMPTY);
      return;
    }
    byte[] page;
    try (InputStream in = assets.open(name)) {
      page = readAll(in, Integer.MAX_VALUE);
    } catch (IOException e) {
      reply(out, 404, TEXT, EMPTY);
      return;
    }
    CRC32 checksum = new CRC32();
    checksum.update(page);
    String tag = "\"" + Long.toHexString(checksum.getValue()) + "-" + page.length + "\"";
    boolean known = request.knownTag.equals(tag);
    out.write(
        ("HTTP/1.1 " + (known ? "304 Not Modified" : "200 OK") + "\r\nContent-Type: " + contentType(name)
                + (known ? "" : "\r\nContent-Length: " + page.length) + "\r\nETag: " + tag
                + "\r\nCache-Control: no-cache\r\n\r\n")
            .getBytes());
    if (!known) {
      out.write(page);
    }
    out.flush();
  }

  // ---------- Messages ----------

  /** Hands a message to every device of the other role. */
  private void forward(Request request, OutputStream out) throws IOException {
    boolean foreignPage =
        request.origin != null && request.host != null && !request.origin.equals("http://" + request.host);
    if (!request.method.equals("POST") || foreignPage) {
      reply(out, 403, TEXT, EMPTY);
      return;
    }
    // One line per message, because a line break ends an event in the stream.
    String message = new String(request.body, StandardCharsets.UTF_8).replace("\n", " ").replace("\r", " ");
    for (Client client : clients) {
      if (!client.role.equals(request.role)) {
        client.messages.add(message);
      }
    }
    reply(out, 200, TEXT, "ok".getBytes());
  }

  /** Server-sent events: delivers messages until the connection breaks, with a ping every two seconds. */
  private void streamEvents(OutputStream out, String role) throws IOException, InterruptedException {
    Client me = new Client(role);
    clients.add(me);
    try {
      out.write(
          ("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\n"
                  + "Connection: close\r\n\r\n"
                  // Browsers would wait three seconds or more before they connect again
                  + "retry: 1000\n\n")
              .getBytes());
      out.flush();
      for (Client client : clients) {
        if (!client.role.equals(role)) {
          client.messages.add("{\"t\":\"hello\"}");
        }
      }
      me.messages.add(ping(role));
      long lastPing = System.nanoTime();
      while (true) {
        String message = me.messages.poll(1, TimeUnit.SECONDS);
        if (System.nanoTime() - lastPing > 2_000_000_000L) {
          me.messages.add(ping(role));
          lastPing = System.nanoTime();
        }
        if (message != null) {
          out.write(("data: " + message + "\n\n").getBytes(StandardCharsets.UTF_8));
          out.flush();
        }
      }
    } finally {
      clients.remove(me);
    }
  }

  /** Tells a device how many devices of the other role are connected. */
  private String ping(String role) {
    int peers = 0;
    for (Client client : clients) {
      if (!client.role.equals(role)) {
        peers++;
      }
    }
    return "{\"t\":\"ping\",\"peers\":" + peers + "}";
  }

  // ---------- Live view ----------

  private void storeFrame(Request request, OutputStream out) throws IOException {
    synchronized (lock) {
      frame = request.body;
      frameView = request.view;
      frameNumber++;
      lock.notifyAll();
    }
    reply(out, 200, TEXT, EMPTY);
  }

  /** Waits up to four seconds for a picture the second device does not have yet (parameter n). */
  private void sendFrame(Request request, OutputStream out) throws IOException, InterruptedException {
    String known = param(request.query, "n");
    long have = known.isEmpty() ? 0 : Long.parseLong(known);
    byte[] picture;
    String view;
    long number;
    synchronized (lock) {
      long end = System.currentTimeMillis() + 4000;
      long rest = 4000;
      while ((frame == null || frameNumber == have) && rest > 0) {
        lock.wait(rest);
        rest = end - System.currentTimeMillis();
      }
      picture = frameNumber == have ? null : frame;
      view = frameView;
      number = frameNumber;
    }
    if (picture == null) {
      reply(out, 204, TEXT, EMPTY);
      return;
    }
    out.write(
        ("HTTP/1.1 200 OK\r\nContent-Type: image/jpeg\r\nContent-Length: " + picture.length
                + "\r\nX-View: " + view + "\r\nX-Seq: " + number + "\r\nCache-Control: no-store\r\n\r\n")
            .getBytes());
    out.write(picture);
    out.flush();
  }

  // ---------- Game logs ----------

  /** Saves a file of a game log (g = game, f = file name, a = 1 to append). */
  private void storeLog(Request request, OutputStream out) throws IOException {
    String game = param(request.query, "g");
    String file = param(request.query, "f");
    if (!game.matches(GAME_ID)) {
      reply(out, 404, TEXT, EMPTY);
      return;
    }
    if (request.method.equals("POST") && file.matches("[A-Za-z0-9._-]{1,40}")) {
      writeLog(game, file, request.body, param(request.query, "a").equals("1"));
    }
    reply(out, 200, TEXT, EMPTY);
  }

  private void sendLog(Request request, OutputStream out) throws IOException {
    String game = param(request.query, "g");
    byte[] zip = zip(game);
    if (zip == null) {
      reply(out, 404, "text/plain; charset=utf-8", "There is no log for this game.".getBytes());
      return;
    }
    out.write(
        ("HTTP/1.1 200 OK\r\nContent-Type: application/zip\r\nContent-Disposition: attachment; filename=\""
                + logName(game) + "\"\r\nContent-Length: " + zip.length + "\r\nCache-Control: no-store\r\n\r\n")
            .getBytes());
    out.write(zip);
    out.flush();
  }

  private synchronized void writeLog(String game, String file, byte[] data, boolean append)
      throws IOException {
    File folder = new File(logs, game);
    if (!folder.isDirectory()) {
      folder.mkdirs();
      deleteOldLogs();
    }
    try (FileOutputStream out = new FileOutputStream(new File(folder, file), append)) {
      out.write(data);
    }
  }

  private void deleteOldLogs() {
    File[] all = logs.listFiles();
    if (all == null) {
      return;
    }
    Arrays.sort(all, Comparator.comparing(File::getName));
    for (int i = 0; i < all.length - MAX_LOGS; i++) {
      File[] files = all[i].listFiles();
      if (files != null) {
        for (File file : files) {
          file.delete();
        }
      }
      all[i].delete();
    }
  }

  /** Log of a game as a ZIP file; null if there is none. */
  public synchronized byte[] zip(String game) throws IOException {
    File[] files = game.matches(GAME_ID) ? new File(logs, game).listFiles() : null;
    if (files == null || files.length == 0) {
      return null;
    }
    Arrays.sort(files, Comparator.comparing(File::getName));
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    try (ZipOutputStream zip = new ZipOutputStream(bytes)) {
      for (File file : files) {
        zip.putNextEntry(new ZipEntry(file.getName()));
        try (InputStream in = new FileInputStream(file)) {
          copy(in, zip, Long.MAX_VALUE);
        }
        zip.closeEntry();
      }
    }
    return bytes.toByteArray();
  }

  /** File name for a log. The game ID is its start time in milliseconds. */
  public static String logName(String game) {
    Date start = new Date(Long.parseLong(game));
    return "chesscam-log-" + new SimpleDateFormat("yyyy-MM-dd-HHmm", Locale.ROOT).format(start) + ".zip";
  }

  // ---------- chess.com ----------

  /** Fetches the public ratings of a chess.com player: read only and without signing in. */
  private void chessCom(String user, OutputStream out) throws IOException {
    if (!user.matches("[A-Za-z0-9_-]{2,30}")) {
      reply(out, 404, JSON, "{}".getBytes());
      return;
    }
    int status;
    byte[] body = "{}".getBytes();
    HttpURLConnection connection = null;
    try {
      URL url = new URL(chessComBase + user.toLowerCase(Locale.ROOT) + "/stats");
      connection = (HttpURLConnection) url.openConnection();
      connection.setConnectTimeout(8000);
      connection.setReadTimeout(10000);
      connection.setRequestProperty("User-Agent", "ChessCam (+https://github.com/Valli-2020/chess-cam)");
      connection.setRequestProperty("Accept", JSON);
      int answer = connection.getResponseCode();
      if (answer == 200) {
        try (InputStream in = connection.getInputStream()) {
          body = readAll(in, 500000);
        }
        status = 200;
      } else if (answer == 404 || answer == 410) {
        status = 404;
      } else {
        status = answer == 429 ? 429 : 502;
      }
    } catch (IOException e) {
      status = 503;
    } finally {
      if (connection != null) {
        connection.disconnect();
      }
    }
    reply(out, status, "application/json; charset=utf-8", body);
  }

  // ---------- Addresses ----------

  /** Addresses for the second device as JSON, Wi-Fi and hotspot first, and the pairing code. */
  private String addresses() {
    List<String> urls = new ArrayList<>();
    try {
      for (NetworkInterface network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
        String name = network.getName();
        if (!network.isUp() || network.isLoopback() || isMobileOrVpn(name)) {
          continue;
        }
        for (InetAddress address : Collections.list(network.getInetAddresses())) {
          if (address instanceof Inet4Address && address.isSiteLocalAddress()) {
            String url = "\"http://" + address.getHostAddress() + ":" + port + "/?k=" + key + "\"";
            urls.add(isWifiOrHotspot(name) ? 0 : urls.size(), url);
          }
        }
      }
    } catch (SocketException e) {
      // No network: the list stays empty and the page asks for Wi-Fi.
    }
    return "{\"u\":[" + String.join(",", urls) + "],\"c\":\"" + code + "\"}";
  }

  private static boolean isWifiOrHotspot(String name) {
    return name.startsWith("wlan") || name.startsWith("swlan") || name.startsWith("ap")
        || name.startsWith("softap");
  }

  private static boolean isMobileOrVpn(String name) {
    return name.startsWith("rmnet") || name.startsWith("ccmni") || name.startsWith("tun");
  }

  // ---------- Helpers ----------

  private static void reply(OutputStream out, int status, String type, byte[] body) throws IOException {
    out.write(
        ("HTTP/1.1 " + status + (status == 200 ? " OK" : " Error") + "\r\nContent-Type: " + type
                + "\r\nContent-Length: " + body.length + "\r\nCache-Control: no-cache\r\n\r\n")
            .getBytes());
    out.write(body);
    out.flush();
  }

  /** Value of a query parameter, not decoded; empty if it is missing. */
  private static String param(String query, String name) {
    for (String part : query.split("&")) {
      if (part.startsWith(name + "=")) {
        return part.substring(name.length() + 1);
      }
    }
    return "";
  }

  private static String contentType(String name) {
    switch (name.substring(name.lastIndexOf('.') + 1)) {
      case "html":
        return "text/html; charset=utf-8";
      case "js":
        return "text/javascript; charset=utf-8";
      case "css":
        return "text/css; charset=utf-8";
      case "wasm":
        return "application/wasm";
      case "png":
        return "image/png";
      default:
        return "application/octet-stream";
    }
  }

  private static byte[] readAll(InputStream in, long limit) throws IOException {
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    copy(in, bytes, limit);
    return bytes.toByteArray();
  }

  /** Copies a stream and stops once the limit is reached. */
  private static void copy(InputStream in, OutputStream out, long limit) throws IOException {
    byte[] buffer = new byte[65536];
    long total = 0;
    int n;
    while (total < limit && (n = in.read(buffer)) > 0) {
      out.write(buffer, 0, n);
      total += n;
    }
  }

  /**
   * Runs the server on a PC for tests, with the fixed key "test".
   *
   * <p>Arguments: folder with the web pages, folder for logs, optionally a replacement for the
   * chess.com interface.
   */
  public static void main(String[] args) throws Exception {
    if (args.length > 2) {
      chessComBase = args[2];
    }
    File pages = new File(args[0]);
    Server server = new Server(name -> new FileInputStream(new File(pages, name)), 8088, "test", new File(args[1]));
    System.out.println("http://localhost:" + server.port + "/?k=test");
    Thread.currentThread().join();
  }
}
