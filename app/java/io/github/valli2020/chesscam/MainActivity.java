/*
 * ChessCam - recognizes the moves on a real chess board
 * Copyright (C) 2026 Valentin (Valli-2020)
 * SPDX-License-Identifier: GPL-3.0-only
 */
package io.github.valli2020.chesscam;

import android.Manifest;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;

/**
 * The only screen of the app: a web view with the camera page, served by {@link Server} on this
 * device. Pages from localhost may use the camera without HTTPS.
 */
public class MainActivity extends Activity {

  private static final int PORT = 8088;
  private static final int CAMERA_REQUEST = 1;
  private static final String[] VIDEO = {PermissionRequest.RESOURCE_VIDEO_CAPTURE};

  private WebView web;
  private Server server;
  private Updater updater;

  /** Request of the web page that waits for the user's answer to Android's camera dialog. */
  private PermissionRequest waiting;

  /** Functions the camera page can call as {@code window.App}. */
  public class Bridge {

    @JavascriptInterface
    public String version() {
      return Updater.installedVersion(MainActivity.this);
    }

    @JavascriptInterface
    public void checkUpdate(boolean manual) {
      updater.check(manual);
    }

    @JavascriptInterface
    public void installUpdate() {
      runOnUiThread(updater::install);
    }

    @JavascriptInterface
    public void commitUpdate() {
      updater.commit();
    }

    /** Opens a page of the project on GitHub in the browser. */
    @JavascriptInterface
    public void openUrl(String url) {
      if (url.startsWith("https://github.com/" + Updater.REPOSITORY)) {
        runOnUiThread(() -> startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))));
      }
    }

    @JavascriptInterface
    public void share(String text) {
      Intent intent = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text);
      runOnUiThread(() -> startActivity(Intent.createChooser(intent, "Share PGN")));
    }

    /** Turns the display almost off while a game is running. */
    @JavascriptInterface
    public void dim(boolean on) {
      runOnUiThread(
          () -> {
            WindowManager.LayoutParams layout = getWindow().getAttributes();
            layout.screenBrightness = on ? 0.01f : WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE;
            getWindow().setAttributes(layout);
          });
    }

    /** Saves a PGN file to Downloads and returns a message for the user. */
    @JavascriptInterface
    public String saveText(String name, String text) {
      if (Build.VERSION.SDK_INT < 29) {
        return "Saving needs Android 10 or newer. Use \"Share PGN\" instead.";
      }
      try {
        saveToDownloads(name, "application/x-chess-pgn", text.getBytes(StandardCharsets.UTF_8));
        return "Saved to Downloads: " + name;
      } catch (IOException | RuntimeException e) {
        return "Saving failed: " + e.getMessage();
      }
    }

    /** Saves the log of a game to Downloads and opens the share menu if wanted. */
    @JavascriptInterface
    public String saveLog(String game, boolean share) {
      if (Build.VERSION.SDK_INT < 29) {
        return "Saving needs Android 10 or newer. Download the log on the second device instead.";
      }
      try {
        byte[] zip = server.zip(game);
        if (zip == null) {
          return "There is no log for this game.";
        }
        String name = Server.logName(game);
        Uri file = saveToDownloads(name, "application/zip", zip);
        if (share) {
          Intent intent =
              new Intent(Intent.ACTION_SEND)
                  .setType("application/zip")
                  .putExtra(Intent.EXTRA_STREAM, file)
                  .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
          runOnUiThread(() -> startActivity(Intent.createChooser(intent, "Share log")));
        }
        return "Saved to Downloads: " + name + " (" + Math.max(1, zip.length / 1048576) + " MB)";
      } catch (IOException | RuntimeException e) {
        return "Saving failed: " + e.getMessage();
      }
    }
  }

  private Uri saveToDownloads(String name, String type, byte[] data) throws IOException {
    ContentValues values = new ContentValues();
    values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
    values.put(MediaStore.MediaColumns.MIME_TYPE, type);
    Uri file = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
    try (OutputStream out = getContentResolver().openOutputStream(file)) {
      out.write(data);
    }
    return file;
  }

  /** Secret for the second device. It never changes, so that a bookmark there keeps working. */
  private String key() {
    SharedPreferences preferences = getSharedPreferences("chesscam", MODE_PRIVATE);
    String key = preferences.getString("key", null);
    if (key == null) {
      key = new BigInteger(60, new SecureRandom()).toString(36);
      preferences.edit().putString("key", key).apply();
    }
    return key;
  }

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    try {
      server = new Server(name -> getAssets().open("www/" + name), PORT, key(), new File(getFilesDir(), "logs"));
    } catch (IOException e) {
      Toast.makeText(this, "The server could not start: " + e.getMessage(), Toast.LENGTH_LONG).show();
      return;
    }
    web = new WebView(this);
    updater =
        new Updater(
            this,
            update -> web.evaluateJavascript("window.onUpdate && window.onUpdate(" + update + ")", null));
    web.setBackgroundColor(0xFF0F0F10);
    setContentView(web);
    WebSettings settings = web.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setMediaPlaybackRequiresUserGesture(false);
    settings.setTextZoom(100);
    web.addJavascriptInterface(new Bridge(), "App");
    web.setWebViewClient(
        new WebViewClient() {
          @Override
          public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return !"localhost".equals(request.getUrl().getHost()); // Never leave the app's own pages.
          }
        });
    web.setWebChromeClient(
        new WebChromeClient() {
          @Override
          public void onPermissionRequest(PermissionRequest request) {
            runOnUiThread(() -> grantCamera(request));
          }
        });
    web.loadUrl("http://localhost:" + server.port + "/cam.html");
  }

  private void grantCamera(PermissionRequest request) {
    if (!"localhost".equals(request.getOrigin().getHost())) {
      request.deny();
    } else if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
      request.grant(VIDEO);
    } else {
      waiting = request;
      requestPermissions(new String[] {Manifest.permission.CAMERA}, CAMERA_REQUEST);
    }
  }

  @Override
  public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
    if (waiting == null) {
      return;
    }
    if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
      waiting.grant(VIDEO);
    } else {
      waiting.deny();
    }
    waiting = null;
  }

  @Override
  protected void onResume() {
    super.onResume();
    if (updater != null) {
      updater.onResume();
    }
  }

  /** Closes open views first and then moves the app to the background, so that a game never ends by accident. */
  @Override
  public void onBackPressed() {
    if (web == null) {
      finish();
      return;
    }
    web.evaluateJavascript(
        "!!(window.goBack && goBack())",
        closedSomething -> {
          if (!"true".equals(closedSomething)) {
            moveTaskToBack(true);
          }
        });
  }

  @Override
  protected void onDestroy() {
    if (updater != null) {
      updater.close();
    }
    if (web != null) {
      web.destroy();
    }
    if (server != null) {
      server.stop();
    }
    super.onDestroy();
  }
}
