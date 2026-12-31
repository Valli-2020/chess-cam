/*
 * ChessCam - recognizes the moves on a real chess board
 * Copyright (C) 2026 Valentin (Valli-2020)
 * SPDX-License-Identifier: GPL-3.0-only
 */
package io.github.valli2020.chesscam;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Updates the app from the releases of its GitHub repository.
 *
 * <p>A check asks GitHub for the latest release and compares version numbers. Nothing is downloaded
 * until the user agrees. The downloaded APK is checked against the SHA-256 checksum GitHub reports
 * and handed to Android's package installer, which only accepts it if it is signed with the same
 * key as the installed app.
 */
class Updater {

  /** Receives progress as JSON, see {@code window.onUpdate} in cam.js. */
  interface Listener {
    void onUpdate(JSONObject state);
  }

  /** What is needed to show and install a release. */
  private static class Release {
    String version;
    String notes;
    String page;
    String apkUrl;
    long apkSize;
    String sha256;
  }

  /** An error whose message is meant for the user. */
  private static class UpdateException extends Exception {
    UpdateException(String message) {
      super(message);
    }
  }

  static final String REPOSITORY = "Valli-2020/chess-cam";

  private static final String LATEST = "https://api.github.com/repos/" + REPOSITORY + "/releases/latest";
  private static final String DOWNLOADS = "https://github.com/"; // any path, the repository may be renamed

  /** The installer reports back through a broadcast that arrives outside of this object. */
  private static Updater current;

  private final Activity activity;
  private final Listener listener;
  private final ExecutorService worker = Executors.newSingleThreadExecutor();

  private volatile Release release;

  /** The verified APK, waiting for {@link #commit()}. */
  private volatile File downloaded;

  private volatile boolean busy;
  private volatile boolean waitingForPermission;

  Updater(Activity activity, Listener listener) {
    this.activity = activity;
    this.listener = listener;
    current = this;
  }

  void close() {
    if (current == this) {
      current = null;
    }
    worker.shutdownNow();
  }

  /** Version of the installed app, for example "5.1". */
  static String installedVersion(Context context) {
    try {
      return context.getPackageManager().getPackageInfo(context.getPackageName(), 0).versionName;
    } catch (PackageManager.NameNotFoundException e) {
      throw new IllegalStateException(e);
    }
  }

  // ---------- Check ----------

  /**
   * Looks for a newer release in the background.
   *
   * @param manual true if the user asked for it. Automatic checks only report a new version and stay
   *     silent otherwise, because the app is often used without internet.
   */
  void check(boolean manual) {
    if (busy) {
      return;
    }
    worker.execute(
        () -> {
          try {
            release = fetchLatest();
            if (release != null && isNewer(release.version, installedVersion(activity))) {
              report(state("available").put("manual", manual));
            } else if (manual) {
              report(state("none").put("manual", true));
            }
          } catch (IOException | JSONException | UpdateException e) {
            if (manual) {
              fail(e instanceof UpdateException ? e.getMessage() : "GitHub cannot be reached right now.");
            }
          } catch (RuntimeException e) {
            // An odd release, for example a tag that is no version, must never crash the app on start.
            if (manual) {
              fail("The latest release could not be read.");
            }
          }
        });
  }

  /** Returns the latest published release, or null if there is none with an APK. */
  private static Release fetchLatest() throws IOException, JSONException, UpdateException {
    HttpURLConnection connection = open(LATEST);
    try {
      connection.setRequestProperty("Accept", "application/vnd.github+json");
      int status = connection.getResponseCode();
      if (status == 404) {
        return null;
      }
      if (status == 403 || status == 429) {
        throw new UpdateException("GitHub is limiting requests. Please try again in an hour.");
      }
      if (status != 200) {
        throw new IOException("HTTP " + status);
      }
      ByteArrayOutputStream bytes = new ByteArrayOutputStream();
      try (InputStream in = connection.getInputStream()) {
        byte[] buffer = new byte[8192];
        int n;
        while ((n = in.read(buffer)) > 0) {
          bytes.write(buffer, 0, n);
        }
      }
      return parse(new JSONObject(bytes.toString("UTF-8")));
    } finally {
      connection.disconnect();
    }
  }

  private static Release parse(JSONObject json) throws JSONException {
    JSONArray assets = json.getJSONArray("assets");
    for (int i = 0; i < assets.length(); i++) {
      JSONObject asset = assets.getJSONObject(i);
      String url = asset.getString("browser_download_url");
      if (asset.getString("name").toLowerCase(Locale.ROOT).endsWith(".apk") && url.startsWith(DOWNLOADS)) {
        Release release = new Release();
        release.version = json.getString("tag_name").replaceFirst("^[vV]", "");
        release.notes = json.isNull("body") ? "" : json.optString("body");
        release.page = json.getString("html_url");
        release.apkUrl = url;
        release.apkSize = asset.getLong("size");
        String digest = asset.isNull("digest") ? "" : asset.optString("digest");
        release.sha256 = digest.startsWith("sha256:") ? digest.substring("sha256:".length()) : null;
        return release;
      }
    }
    return null;
  }

  /** Compares version numbers part by part, so that 5.10 is newer than 5.9 and 5 equals 5.0. */
  static boolean isNewer(String candidate, String installed) {
    String[] a = candidate.split("[^0-9]+");
    String[] b = installed.split("[^0-9]+");
    for (int i = 0; i < Math.max(a.length, b.length); i++) {
      int x = i < a.length && !a[i].isEmpty() ? Integer.parseInt(a[i]) : 0;
      int y = i < b.length && !b[i].isEmpty() ? Integer.parseInt(b[i]) : 0;
      if (x != y) {
        return x > y;
      }
    }
    return false;
  }

  // ---------- Download and installation ----------

  /**
   * Downloads the release found by the last check and reports "ready". The page then calls {@link
   * #commit()}, or waits until a game that was started in the meantime is over.
   */
  void install() {
    Release wanted = release;
    if (busy || wanted == null) {
      return;
    }
    if (!activity.getPackageManager().canRequestPackageInstalls()) {
      waitingForPermission = true;
      activity.startActivity(
          new Intent(
              Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.getPackageName())));
      return;
    }
    busy = true;
    worker.execute(
        () -> {
          try {
            File apk = download(wanted);
            verify(apk, wanted);
            downloaded = apk;
            busy = false;
            report(state("ready"));
          } catch (UpdateException e) {
            fail(e.getMessage());
          } catch (IOException | JSONException e) {
            fail("The download failed. Please check the internet connection.");
          } catch (RuntimeException e) {
            fail("The update could not be checked: " + e.getMessage());
          }
        });
  }

  /** Installs the downloaded APK. Android ends the app while doing so. */
  void commit() {
    File apk = downloaded;
    if (busy || apk == null) {
      return;
    }
    busy = true;
    downloaded = null;
    worker.execute(
        () -> {
          try {
            report(state("installing"));
            handToInstaller(apk);
          } catch (IOException | JSONException | RuntimeException e) {
            fail("The update could not be installed: " + e.getMessage());
          }
        });
  }

  /** Continues once the user comes back from the settings page for unknown apps. */
  void onResume() {
    if (!waitingForPermission) {
      return;
    }
    waitingForPermission = false;
    if (activity.getPackageManager().canRequestPackageInstalls()) {
      install();
    } else {
      fail("Android does not allow ChessCam to install updates yet. Please allow it in the settings.");
    }
  }

  private File download(Release wanted) throws IOException, JSONException {
    File apk = new File(activity.getCacheDir(), "update.apk");
    HttpURLConnection connection = open(wanted.apkUrl);
    try (InputStream in = connection.getInputStream();
        OutputStream out = new FileOutputStream(apk)) {
      byte[] buffer = new byte[65536];
      long done = 0;
      int shown = -1;
      int n;
      while ((n = in.read(buffer)) > 0) {
        out.write(buffer, 0, n);
        done += n;
        int percent = (int) Math.min(100, done * 100 / Math.max(1, wanted.apkSize));
        if (percent != shown) {
          shown = percent;
          report(state("downloading").put("percent", percent));
        }
      }
    } finally {
      connection.disconnect();
    }
    return apk;
  }

  /** Refuses incomplete, altered, foreign and outdated files. Android checks the signature itself. */
  private void verify(File apk, Release wanted) throws IOException, UpdateException {
    if (apk.length() != wanted.apkSize || (wanted.sha256 != null && !sha256(apk).equals(wanted.sha256))) {
      throw new UpdateException("The download is damaged. Please try again.");
    }
    PackageManager packages = activity.getPackageManager();
    PackageInfo update = packages.getPackageArchiveInfo(apk.getPath(), 0);
    if (update == null || !activity.getPackageName().equals(update.packageName)) {
      throw new UpdateException("The release does not contain a valid ChessCam app.");
    }
    try {
      if (update.versionCode <= packages.getPackageInfo(update.packageName, 0).versionCode) {
        throw new UpdateException("The release is not newer than the installed app.");
      }
    } catch (PackageManager.NameNotFoundException e) {
      throw new IllegalStateException(e);
    }
  }

  private static String sha256(File file) throws IOException {
    try (InputStream in = new FileInputStream(file)) {
      MessageDigest digest = MessageDigest.getInstance("SHA-256");
      byte[] buffer = new byte[65536];
      int n;
      while ((n = in.read(buffer)) > 0) {
        digest.update(buffer, 0, n);
      }
      StringBuilder hex = new StringBuilder();
      for (byte b : digest.digest()) {
        hex.append(String.format(Locale.ROOT, "%02x", b));
      }
      return hex.toString();
    } catch (java.security.NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }

  /** Hands the APK to Android. The result arrives in {@link InstallReceiver}. */
  private void handToInstaller(File apk) throws IOException {
    PackageInstaller installer = activity.getPackageManager().getPackageInstaller();
    PackageInstaller.SessionParams params =
        new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
    params.setAppPackageName(activity.getPackageName());
    params.setSize(apk.length());
    if (Build.VERSION.SDK_INT >= 31) {
      // The user already agreed in the app. Android still asks where its rules require it.
      params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
    }
    int id = installer.createSession(params);
    try (PackageInstaller.Session session = installer.openSession(id)) {
      try (InputStream in = new FileInputStream(apk);
          OutputStream out = session.openWrite("ChessCam.apk", 0, apk.length())) {
        byte[] buffer = new byte[65536];
        int n;
        while ((n = in.read(buffer)) > 0) {
          out.write(buffer, 0, n);
        }
        session.fsync(out);
      }
      int flags = PendingIntent.FLAG_UPDATE_CURRENT;
      if (Build.VERSION.SDK_INT >= 31) {
        flags |= PendingIntent.FLAG_MUTABLE; // The installer adds the result to the intent.
      }
      Intent result = new Intent(activity, InstallReceiver.class);
      session.commit(PendingIntent.getBroadcast(activity, id, result, flags).getIntentSender());
    }
  }

  /** Receives the installer's result, and its request to ask the user for confirmation. */
  public static class InstallReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
      int status =
          intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
      if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
        Intent confirmation = intent.getParcelableExtra(Intent.EXTRA_INTENT);
        if (confirmation != null) {
          context.startActivity(confirmation.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
        return;
      }
      // After a successful update Android ends the app, so only failures are left to report.
      if (status != PackageInstaller.STATUS_SUCCESS && current != null) {
        current.fail(describe(status));
      }
    }

    private static String describe(int status) {
      switch (status) {
        case PackageInstaller.STATUS_FAILURE_ABORTED:
          return "The update was cancelled.";
        case PackageInstaller.STATUS_FAILURE_STORAGE:
          return "There is not enough free storage for the update.";
        case PackageInstaller.STATUS_FAILURE_CONFLICT:
        case PackageInstaller.STATUS_FAILURE_INCOMPATIBLE:
          return "Android refused the update because it does not match the installed app.";
        case PackageInstaller.STATUS_FAILURE_BLOCKED:
          return "The update was blocked on this device.";
        default:
          return "The update could not be installed.";
      }
    }
  }

  // ---------- Helpers ----------

  private static HttpURLConnection open(String url) throws IOException {
    HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
    connection.setConnectTimeout(10000);
    connection.setReadTimeout(20000);
    connection.setRequestProperty("User-Agent", "ChessCam");
    return connection;
  }

  private JSONObject state(String name) throws JSONException {
    JSONObject state = new JSONObject().put("state", name);
    Release known = release;
    if (known != null) {
      state.put("version", known.version).put("notes", known.notes).put("url", known.page);
    }
    return state;
  }

  private void fail(String message) {
    busy = false;
    try {
      report(state("error").put("message", message));
    } catch (JSONException e) {
      throw new IllegalStateException(e);
    }
  }

  private void report(JSONObject state) {
    activity.runOnUiThread(() -> listener.onUpdate(state));
  }
}
