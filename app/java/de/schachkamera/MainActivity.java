package de.schachkamera;
import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import java.io.OutputStream;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.Toast;

public class MainActivity extends Activity {
  private WebView web; private Server server; private PermissionRequest waiting;

  public class Bridge {
    @JavascriptInterface public void share(String text) {
      runOnUiThread(() -> { Intent i = new Intent(Intent.ACTION_SEND); i.setType("text/plain"); i.putExtra(Intent.EXTRA_TEXT, text); startActivity(Intent.createChooser(i, "PGN teilen")); });
    }
    @JavascriptInterface public void dim(boolean on) {
      runOnUiThread(() -> { WindowManager.LayoutParams l = getWindow().getAttributes(); l.screenBrightness = on ? 0.01f : WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE; getWindow().setAttributes(l); });
    }
    /** Text (PGN) in die Downloads legen. */
    @JavascriptInterface public String saveText(String name, String text) {
      if (Build.VERSION.SDK_INT < 29) return "Speichern braucht Android 10 oder neuer. Nutze „PGN teilen“.";
      try {
        ContentValues v = new ContentValues(); v.put(MediaStore.MediaColumns.DISPLAY_NAME, name); v.put(MediaStore.MediaColumns.MIME_TYPE, "application/x-chess-pgn");
        Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        try (OutputStream o = getContentResolver().openOutputStream(u)) { o.write(text.getBytes("UTF-8")); }
        return "Gespeichert unter Downloads: " + name;
      } catch (Exception e) { return "Speichern fehlgeschlagen: " + e.getMessage(); }
    }
    /** Log als ZIP in die Downloads legen und auf Wunsch gleich das Teilen-Menü öffnen. */
    @JavascriptInterface public String saveLog(String id, boolean share) {
      if (Build.VERSION.SDK_INT < 29) return "Speichern braucht Android 10 oder neuer. Lade das Log auf dem zweiten Gerät.";
      try {
        byte[] z = server.zip(id); if (z == null) return "Zu dieser Partie gibt es kein Log.";
        String name = Server.logName(id);
        ContentValues v = new ContentValues(); v.put(MediaStore.MediaColumns.DISPLAY_NAME, name); v.put(MediaStore.MediaColumns.MIME_TYPE, "application/zip");
        Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        try (OutputStream o = getContentResolver().openOutputStream(u)) { o.write(z); }
        if (share) runOnUiThread(() -> { Intent i = new Intent(Intent.ACTION_SEND); i.setType("application/zip"); i.putExtra(Intent.EXTRA_STREAM, u); i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION); startActivity(Intent.createChooser(i, "Log teilen")); });
        return "Gespeichert unter Downloads: " + name + " (" + Math.max(1, z.length / 1048576) + " MB)";
      } catch (Exception e) { return "Speichern fehlgeschlagen: " + e.getMessage(); }
    }
  }
  private String key() {   // bleibt gleich, damit ein Lesezeichen auf dem iPhone weiter funktioniert
    SharedPreferences p = getSharedPreferences("schachkamera", MODE_PRIVATE); String k = p.getString("key", null);
    if (k == null) { k = new java.math.BigInteger(60, new java.security.SecureRandom()).toString(36); p.edit().putString("key", k).apply(); }
    return k;
  }
  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    try { server = new Server(n -> getAssets().open("www/" + n), 8080, key(), new java.io.File(getFilesDir(), "logs")); }
    catch (Exception e) { Toast.makeText(this, "Server konnte nicht starten: " + e.getMessage(), Toast.LENGTH_LONG).show(); return; }
    web = new WebView(this); web.setBackgroundColor(0xFF0F0F10); setContentView(web);
    WebSettings s = web.getSettings(); s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setMediaPlaybackRequiresUserGesture(false); s.setTextZoom(100);
    web.addJavascriptInterface(new Bridge(), "App");
    web.setWebViewClient(new WebViewClient() {
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return !"localhost".equals(r.getUrl().getHost()); }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public void onPermissionRequest(PermissionRequest r) {
        runOnUiThread(() -> {
          if (!"localhost".equals(r.getOrigin().getHost())) { r.deny(); return; }
          if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) r.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
          else { waiting = r; requestPermissions(new String[]{Manifest.permission.CAMERA}, 1); }
        });
      }
    });
    web.loadUrl("http://localhost:" + server.port + "/cam.html");
  }
  @Override public void onRequestPermissionsResult(int c, String[] p, int[] g) {
    if (waiting == null) return;
    if (g.length > 0 && g[0] == PackageManager.PERMISSION_GRANTED) waiting.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE}); else waiting.deny();
    waiting = null;
  }
  @Override public void onBackPressed() { if (web == null) { finish(); return; } web.evaluateJavascript("!!(window.goBack&&goBack())", r -> { if (!"true".equals(r)) moveTaskToBack(true); }); }   // laufende Partie nicht versehentlich beenden
  @Override protected void onDestroy() { if (web != null) web.destroy(); if (server != null) server.stop(); super.onDestroy(); }
}
