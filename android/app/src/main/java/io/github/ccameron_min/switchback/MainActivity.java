package io.github.ccameron_min.switchback;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.speech.tts.TextToSpeech;
import android.util.Base64;
import android.util.Log;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Shows the web app from the files inside this one, and gives it what a browser can't: see {@link Bridge}. */
public class MainActivity extends Activity {
    /** An address Google reserves for files inside an app. It never goes out to the network. */
    private static final String HOST = "appassets.androidplatform.net", HOME = "https://" + HOST + "/index.html", TAG = "Switchback";
    private static final String DFO = "https://www.pac.dfo-mpo.gc.ca/fm-gp/rec/";
    private static final int ASK_RECORD = 1, ASK_LOCATE = 2, PICK_FILE = 3, SAVE_FILE = 4, TAKE_PHOTO = 5, SAVE_PARTS = 6, MAX_IMPORT = 50_000_000;
    private static final Map<String, String> TYPES = new HashMap<>();
    static {
        String[] t = { "html", "text/html", "js", "text/javascript", "mjs", "text/javascript", "css", "text/css", "json", "application/json",
            "svg", "image/svg+xml", "png", "image/png", "txt", "text/plain", "wasm", "application/wasm" };
        for (int i = 0; i < t.length; i += 2) TYPES.put(t[i], t[i + 1]);
    }

    private WebView web;
    private TextToSpeech voice;
    private boolean voiceReady;
    private String recordId;
    private volatile String incoming;
    private byte[] toSave;
    private Uri shot;
    private ValueCallback<Uri[]> picked;
    private GeolocationPermissions.Callback locate;
    private final Runnable fixed = () -> runOnUiThread(() -> event("fix"));

    @SuppressLint({ "SetJavaScriptEnabled", "AddJavascriptInterface" })
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.edge));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v, in) -> {
                Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setGeolocationEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false); // keeps spoken directions going with the screen off
        web.addJavascriptInterface(new Bridge(), "SwitchbackAndroid");
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Prompts());
        TrackService.onFix = fixed;
        if (state == null) take(getIntent());
        web.loadUrl(HOME);
    }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        take(i);
        if (incoming != null) event("file");
    }

    @Override protected void onDestroy() {
        if (TrackService.onFix == fixed) TrackService.onFix = null;
        if (voice != null) voice.shutdown();
        if (web != null) {
            ((FrameLayout) web.getParent()).removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    /** Closes whatever is open in the page first, then leaves the app running in the background. */
    @SuppressWarnings("deprecation") @Override public void onBackPressed() {
        if (web == null) { finish(); return; }
        if (!String.valueOf(web.getUrl()).startsWith(HOME) && web.canGoBack()) { web.goBack(); return; }
        web.evaluateJavascript("!!(window.switchbackEvent&&window.switchbackEvent('back'))", r -> { if (!"true".equals(r)) moveTaskToBack(true); });
    }

    private void event(String name) {
        if (web != null) web.evaluateJavascript("window.switchbackEvent&&window.switchbackEvent('" + name + "')", null);
    }

    private final class Pages extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            String scheme = String.valueOf(u.getScheme());
            if (scheme.equals("https") && HOST.equals(u.getHost())) return false;
            if (scheme.equals("https") || scheme.equals("http") || scheme.equals("mailto") || scheme.equals("tel")) open(new Intent(Intent.ACTION_VIEW, u));
            return true;
        }

        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (!HOST.equals(u.getHost())) return null;
            String path = String.valueOf(u.getPath());
            if (path.startsWith("/dfo/")) return fetch(DFO + "tidal-maree/" + path.substring(5));
            if (path.startsWith("/dfo-fresh/")) return fetch(DFO + "fresh-douce/" + path.substring(11));
            String type = TYPES.get(path.substring(path.lastIndexOf('.') + 1));
            try {
                return answer(200, "OK", type == null ? "application/octet-stream" : type, getAssets().open("www" + path));
            } catch (IOException e) {
                return none(404, "Not Found");
            }
        }

        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { // out of memory: open again rather than close the app
            Log.w(TAG, "Page process ended, crashed: " + d.didCrash());
            recreate();
            return true;
        }
    }

    private static WebResourceResponse answer(int code, String why, String type, InputStream body) {
        Map<String, String> h = new HashMap<>();
        h.put("Cache-Control", "no-store");
        h.put("X-Content-Type-Options", "nosniff");
        boolean words = type.startsWith("text/") || type.endsWith("json");
        return new WebResourceResponse(type, words ? "utf-8" : null, code, why, h, body);
    }

    private static WebResourceResponse none(int code, String why) {
        return answer(code, why, "text/plain", new ByteArrayInputStream(new byte[0]));
    }

    /** A web page may not read the fisheries department's pages from another site, so they are fetched here, straight from the department. */
    private static WebResourceResponse fetch(String url) {
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(20000);
            c.setReadTimeout(30000);
            if (c.getResponseCode() != 200 || !"www.pac.dfo-mpo.gc.ca".equals(c.getURL().getHost())) {
                c.disconnect();
                return none(502, "Bad Gateway");
            }
            return answer(200, "OK", "text/html", c.getInputStream());
        } catch (IOException | RuntimeException e) {
            return none(502, "Bad Gateway");
        }
    }

    private final class Prompts extends WebChromeClient {
        @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
            if (canLocate()) { cb.invoke(origin, true, false); return; }
            locate = cb;
            requestPermissions(new String[] { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, ASK_LOCATE);
        }

        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (picked != null) picked.onReceiveValue(null);
            picked = cb;
            String[] types = p.getAcceptTypes();
            boolean photos = types != null && types.length > 0 && types[0].startsWith("image/");
            if (photos && p.isCaptureEnabled()) return camera();
            // phones rarely know the type of a GPX file, so a filter would hide them
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(photos ? "image/*" : "*/*")
                .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            try {
                startActivityForResult(i, PICK_FILE);
                return true;
            } catch (ActivityNotFoundException e) {
                picked = null;
                return false;
            }
        }
    }

    /** Opens the phone's own camera app, which writes the photo into a file of ours. That way no camera permission is needed. */
    private boolean camera() {
        try {
            shot = SharedFiles.put(this, "photo-" + System.currentTimeMillis() + ".jpg", new byte[0]);
            Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, shot)
                .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            i.setClipData(ClipData.newRawUri("photo", shot));
            startActivityForResult(i, TAKE_PHOTO);
            return true;
        } catch (IOException | RuntimeException e) {
            Log.w(TAG, "No camera", e);
            picked = null;
            event("noapp");
            return false;
        }
    }

    private boolean has(String p) { return checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED; }
    private boolean canLocate() { return has(Manifest.permission.ACCESS_FINE_LOCATION) || has(Manifest.permission.ACCESS_COARSE_LOCATION); }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        if (code == ASK_LOCATE && locate != null) {
            locate.invoke("https://" + HOST + "/", canLocate(), false);
            locate = null;
        }
        if (code == ASK_RECORD && results.length > 0) startRecording(); // empty when Android dropped the question
    }

    private void startRecording() {
        String id = recordId;
        recordId = null;
        if (id == null) return;
        if (!has(Manifest.permission.ACCESS_FINE_LOCATION)) { event("denied"); return; }
        try {
            TrackService.start(this, id);
            event("recording");
        } catch (RuntimeException e) {
            Log.w(TAG, "Recording refused", e);
            event("denied");
        }
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        if (code == PICK_FILE && picked != null) {
            List<Uri> out = new ArrayList<>();
            if (result == RESULT_OK && data != null) {
                ClipData c = data.getClipData();
                if (c != null) for (int i = 0; i < c.getItemCount(); i++) out.add(c.getItemAt(i).getUri());
                else if (data.getData() != null) out.add(data.getData());
            }
            picked.onReceiveValue(out.isEmpty() ? null : out.toArray(new Uri[0]));
            picked = null;
        }
        if (code == TAKE_PHOTO && picked != null) {
            picked.onReceiveValue(result == RESULT_OK && shot != null ? new Uri[] { shot } : null);
            picked = null;
            shot = null;
        }
        if (code == SAVE_PARTS) {
            File f = parts();
            if (result == RESULT_OK && data != null && data.getData() != null) try (InputStream in = new FileInputStream(f); OutputStream o = getContentResolver().openOutputStream(data.getData(), "wt")) {
                byte[] buf = new byte[65536];
                for (int n; (n = in.read(buf)) > 0;) o.write(buf, 0, n);
                event("saved");
            } catch (IOException | RuntimeException e) {
                Log.w(TAG, "File not saved", e);
                event("unsaved");
            }
            f.delete();
        }
        if (code == SAVE_FILE) {
            byte[] b = toSave;
            toSave = null;
            if (result != RESULT_OK || data == null || data.getData() == null || b == null) return;
            try (OutputStream o = getContentResolver().openOutputStream(data.getData(), "wt")) {
                o.write(b);
                event("saved");
            } catch (IOException | RuntimeException e) {
                Log.w(TAG, "File not saved", e);
                event("unsaved");
            }
        }
    }

    /** A GPX file opened from or shared by another app. The page asks for it when it is ready. */
    @SuppressWarnings("deprecation") private void take(Intent i) {
        Uri u = i == null ? null : Intent.ACTION_VIEW.equals(i.getAction()) ? i.getData()
            : Intent.ACTION_SEND.equals(i.getAction()) ? (Uri) i.getParcelableExtra(Intent.EXTRA_STREAM) : null;
        if (u == null || !"content".equals(u.getScheme()) || (getPackageName() + ".files").equals(u.getAuthority())) return;
        try (InputStream in = getContentResolver().openInputStream(u)) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[65536];
            for (int n; (n = in.read(buf)) > 0;) {
                b.write(buf, 0, n);
                if (b.size() > MAX_IMPORT) return;
            }
            incoming = new String(b.toByteArray(), StandardCharsets.UTF_8);
        } catch (IOException | RuntimeException e) {
            Log.w(TAG, "File not read", e);
        }
    }

    private File parts() { return new File(getCacheDir(), "save.part"); }

    private void open(Intent i) {
        try { startActivity(i); } catch (ActivityNotFoundException e) { event("noapp"); }
    }

    /**
     * What the page can ask for (the other end is src/native.ts). Only the files inside this app ever run in the page, and other
     * addresses open in the browser. Calls arrive on a thread of their own.
     */
    private final class Bridge {
        @JavascriptInterface public void record(String id) {
            runOnUiThread(() -> {
                boolean asking = recordId != null;
                recordId = id;
                if (asking) return; // the permission window is already open, and Android turns down a second one
                List<String> ask = new ArrayList<>();
                if (!has(Manifest.permission.ACCESS_FINE_LOCATION)) {
                    ask.add(Manifest.permission.ACCESS_FINE_LOCATION);
                    ask.add(Manifest.permission.ACCESS_COARSE_LOCATION);
                }
                if (Build.VERSION.SDK_INT >= 33 && !has(Manifest.permission.POST_NOTIFICATIONS)) ask.add(Manifest.permission.POST_NOTIFICATIONS);
                if (ask.isEmpty()) startRecording(); else requestPermissions(ask.toArray(new String[0]), ASK_RECORD);
            });
        }
        @JavascriptInterface public void stop() { TrackService.stop(MainActivity.this); }
        @JavascriptInterface public boolean recording() { return TrackService.running; }
        @JavascriptInterface public String fixes(String id, double from) { return TrackService.read(MainActivity.this, id, (long) from); }
        @JavascriptInterface public void awake(boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }
        @JavascriptInterface public void say(String text) {
            runOnUiThread(() -> {
                if (voice == null) voice = new TextToSpeech(MainActivity.this, st -> {
                    voiceReady = st == TextToSpeech.SUCCESS;
                    if (voiceReady) voice.speak(text, TextToSpeech.QUEUE_ADD, null, "cue");
                });
                else if (voiceReady) voice.speak(text, TextToSpeech.QUEUE_ADD, null, "cue");
            });
        }
        @JavascriptInterface public void copy(String text) {
            runOnUiThread(() -> getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Switchback", text)));
        }
        @JavascriptInterface public void shareText(String title, String text) {
            Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, title).putExtra(Intent.EXTRA_TEXT, text);
            runOnUiThread(() -> open(Intent.createChooser(i, null)));
        }
        @JavascriptInterface public boolean shareFile(String name, String type, String base64) { return pass(Intent.ACTION_SEND, name, type, base64); }
        @JavascriptInterface public boolean openFile(String name, String type, String base64) { return pass(Intent.ACTION_VIEW, name, type, base64); }
        private boolean pass(String action, String name, String type, String base64) {
            try {
                Uri u = SharedFiles.put(MainActivity.this, name, Base64.decode(base64, Base64.DEFAULT));
                Intent i = new Intent(action).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                i.setClipData(ClipData.newRawUri(name, u));
                boolean send = action.equals(Intent.ACTION_SEND);
                if (send) i.setType(type).putExtra(Intent.EXTRA_STREAM, u); else i.setDataAndType(u, type);
                runOnUiThread(() -> open(send ? Intent.createChooser(i, null).putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, new ComponentName[] { getComponentName() }) : i));
                return true;
            } catch (IOException | RuntimeException e) {
                Log.w(TAG, "File not passed on", e);
                return false;
            }
        }
        @JavascriptInterface public void saveFile(String name, String type, String base64) {
            byte[] b = Base64.decode(base64, Base64.DEFAULT);
            runOnUiThread(() -> {
                toSave = b;
                try {
                    startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type).putExtra(Intent.EXTRA_TITLE, name), SAVE_FILE);
                } catch (ActivityNotFoundException e) {
                    toSave = null;
                    event("unsaved");
                }
            });
        }
        @JavascriptInterface public boolean savePart(String base64, boolean first) {
            try (FileOutputStream o = new FileOutputStream(parts(), !first)) {
                o.write(Base64.decode(base64, Base64.DEFAULT));
                return true;
            } catch (IOException | RuntimeException e) {
                Log.w(TAG, "Part not kept", e);
                return false;
            }
        }
        @JavascriptInterface public void saveParts(String name, String type) {
            runOnUiThread(() -> {
                try {
                    startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type).putExtra(Intent.EXTRA_TITLE, name), SAVE_PARTS);
                } catch (ActivityNotFoundException e) {
                    event("unsaved");
                }
            });
        }
        /** The file another app handed over, once. */
        @JavascriptInterface public String incoming() {
            String s = incoming;
            incoming = null;
            return s == null ? "" : s;
        }
    }
}
