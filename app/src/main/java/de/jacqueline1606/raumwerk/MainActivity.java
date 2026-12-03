package de.jacqueline1606.raumwerk;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebViewAssetLoader;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends Activity {
    private static final int PICK_FILE = 1;
    private static final String HOST = "appassets.androidplatform.net";
    private static final String UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private volatile String shared = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (HOST.equals(u.getHost())) return false;
                openExternal(u.toString());
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                try {
                    startActivityForResult(params.createIntent(), PICK_FILE);
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });

        web.addJavascriptInterface(new Bridge(), "Android");
        handleIntent(getIntent());

        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl("https://" + HOST + "/assets/index.html");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
        web.evaluateJavascript("window.onShared && window.onShared()", null);
    }

    /** Bild oder Link, der über „Teilen“ an die App geschickt wurde. */
    private void handleIntent(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        try {
            JSONObject o = new JSONObject();
            String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (subject != null) o.put("subject", subject);
            if (text != null) o.put("text", text);
            String type = intent.getType();
            Uri stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (stream != null && type != null && type.startsWith("image/")) {
                String img = imageDataUrl(stream);
                if (img != null) o.put("image", img);
            }
            shared = o.toString();
        } catch (Exception ignored) {
        }
        intent.setAction(null);
    }

    private String imageDataUrl(Uri uri) {
        try {
            BitmapFactory.Options b = new BitmapFactory.Options();
            b.inJustDecodeBounds = true;
            try (InputStream in = getContentResolver().openInputStream(uri)) { BitmapFactory.decodeStream(in, null, b); }
            int sample = 1;
            while (Math.max(b.outWidth, b.outHeight) / sample > 1600) sample *= 2;
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inSampleSize = sample;
            Bitmap bmp;
            try (InputStream in = getContentResolver().openInputStream(uri)) { bmp = BitmapFactory.decodeStream(in, null, o); }
            if (bmp == null) return null;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            boolean png = bmp.hasAlpha();
            bmp.compress(png ? Bitmap.CompressFormat.PNG : Bitmap.CompressFormat.JPEG, 90, out);
            return "data:image/" + (png ? "png" : "jpeg") + ";base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            return null;
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        web.saveState(outState);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == PICK_FILE && fileCallback != null) {
            fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            fileCallback = null;
        }
    }

    private void openExternal(String url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (Exception ignored) {
        }
    }

    private static byte[] download(String url, int limit, String[] typeOut) throws Exception {
        String u = url;
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(15000);
            c.setReadTimeout(25000);
            c.setRequestProperty("User-Agent", UA);
            c.setRequestProperty("Accept-Language", "de-DE,de;q=0.9,en;q=0.7");
            int code = c.getResponseCode();
            if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) {
                u = new URL(new URL(u), c.getHeaderField("Location")).toString();
                c.disconnect();
                continue;
            }
            if (code >= 400) throw new Exception("HTTP " + code);
            typeOut[0] = c.getContentType();
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int n, total = 0;
                while ((n = in.read(buf)) > 0) {
                    total += n;
                    if (total > limit) break;
                    out.write(buf, 0, n);
                }
                return out.toByteArray();
            } finally {
                c.disconnect();
            }
        }
        throw new Exception("Zu viele Weiterleitungen");
    }

    /** Wird im JavaScript als window.Android angesprochen. */
    private class Bridge {
        @JavascriptInterface
        public int getVersionCode() { return BuildConfig.VERSION_CODE; }

        @JavascriptInterface
        public String getVersionName() { return BuildConfig.VERSION_NAME; }

        @JavascriptInterface
        public void openUrl(String url) {
            if (url != null && url.startsWith("https://")) runOnUiThread(() -> openExternal(url));
        }

        @JavascriptInterface
        public String takeShared() {
            String s = shared;
            shared = null;
            return s == null ? "" : s;
        }

        /** Lädt eine Webseite (Text) oder ein Bild (als data:-URL) ohne CORS-Grenzen; Antwort über window.__fetched. */
        @JavascriptInterface
        public void fetch(String id, String url, boolean asImage) {
            new Thread(() -> {
                String result = null;
                try {
                    if (url != null && (url.startsWith("https://") || url.startsWith("http://"))) {
                        String[] type = {null};
                        byte[] data = download(url, asImage ? 15_000_000 : 6_000_000, type);
                        String ct = type[0] == null ? "" : type[0].toLowerCase();
                        if (asImage) {
                            String mime = ct.startsWith("image/") ? ct.split(";")[0] : "image/jpeg";
                            if (mime.contains("webp") || mime.contains("avif") || mime.contains("svg")) {
                                Bitmap bmp = BitmapFactory.decodeByteArray(data, 0, data.length);
                                if (bmp != null) {
                                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                                    bmp.compress(Bitmap.CompressFormat.PNG, 100, out);
                                    data = out.toByteArray();
                                    mime = "image/png";
                                }
                            }
                            result = "data:" + mime + ";base64," + Base64.encodeToString(data, Base64.NO_WRAP);
                        } else {
                            Charset cs = StandardCharsets.UTF_8;
                            Matcher m = Pattern.compile("charset=([\\w-]+)").matcher(ct);
                            if (m.find()) try { cs = Charset.forName(m.group(1)); } catch (Exception ignored) { }
                            result = new String(data, cs);
                        }
                    }
                } catch (Exception ignored) {
                    result = null;
                }
                final String js = "window.__fetched(" + JSONObject.quote(id) + "," + (result == null ? "null" : JSONObject.quote(result)) + ")";
                runOnUiThread(() -> web.evaluateJavascript(js, null));
            }).start();
        }

        /** POST (z. B. an die Claude-API); Antwort {status, body} über window.__fetched. Nur https. */
        @JavascriptInterface
        public void post(String id, String url, String headersJson, String body) {
            new Thread(() -> {
                String result = null;
                try {
                    if (url != null && url.startsWith("https://")) {
                        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                        c.setRequestMethod("POST");
                        c.setDoOutput(true);
                        c.setConnectTimeout(20000);
                        c.setReadTimeout(140000);
                        JSONObject hj = new JSONObject(headersJson == null ? "{}" : headersJson);
                        java.util.Iterator<String> it = hj.keys();
                        while (it.hasNext()) { String k = it.next(); c.setRequestProperty(k, hj.getString(k)); }
                        try (OutputStream os = c.getOutputStream()) { os.write(body.getBytes(StandardCharsets.UTF_8)); }
                        int code = c.getResponseCode();
                        InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
                        ByteArrayOutputStream out = new ByteArrayOutputStream();
                        if (in != null) try (InputStream i2 = in) { byte[] buf = new byte[16384]; int n; while ((n = i2.read(buf)) > 0) out.write(buf, 0, n); }
                        JSONObject o = new JSONObject();
                        o.put("status", code);
                        o.put("body", new String(out.toByteArray(), StandardCharsets.UTF_8));
                        result = o.toString();
                        c.disconnect();
                    }
                } catch (Exception e) {
                    result = null;
                }
                final String js = "window.__fetched(" + JSONObject.quote(id) + "," + (result == null ? "null" : JSONObject.quote(result)) + ")";
                runOnUiThread(() -> web.evaluateJavascript(js, null));
            }).start();
        }

        @JavascriptInterface
        public String saveFile(String name, String mime, String content) {
            String safe = name.replaceAll("[^\\wäöüÄÖÜß.\\-]", "_");
            byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                    v.put(MediaStore.Downloads.MIME_TYPE, mime);
                    v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Raumwerk");
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    if (uri == null) return "Speichern fehlgeschlagen";
                    try (OutputStream os = getContentResolver().openOutputStream(uri)) { os.write(bytes); }
                    return "Gespeichert in Downloads/Raumwerk: " + safe;
                } else {
                    File dir = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "Raumwerk");
                    if (!dir.exists()) dir.mkdirs();
                    File f = new File(dir, safe);
                    try (FileOutputStream os = new FileOutputStream(f)) { os.write(bytes); }
                    return "Gespeichert: " + f.getAbsolutePath();
                }
            } catch (Exception e) {
                return "Speichern fehlgeschlagen: " + e.getMessage();
            }
        }
    }
}
