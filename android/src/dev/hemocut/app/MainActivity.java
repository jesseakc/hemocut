package dev.hemocut.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.inputmethod.InputMethodManager;
import android.webkit.DownloadListener;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Hemocut Android shell.
 *
 * A native WebView wrapper around the mobile-first Hemocut PWA. It connects to
 * a Hemocut studio server running either on this phone (Termux) or on a
 * computer on the same network. v0.1 is a thin client: all editing, rendering
 * and Director calls happen in the Hemocut studio server, not in this APK.
 */
public class MainActivity extends Activity {

    private static final String PREFS = "hemocut";
    private static final String KEY_URL = "server_url";
    private static final String DEFAULT_URL = "http://127.0.0.1:8787";
    private static final String TERMUX_PACKAGE = "com.termux";
    private static final String TERMUX_SH = "/data/data/com.termux/files/usr/bin/sh";
    private static final String TERMUX_START_SCRIPT =
            "/data/data/com.termux/files/home/hemocut/start-hemocut.sh";
    private static final int REQ_FILE = 1001;
    private static final int REQ_TERMUX_PERM = 1002;
    private static final String TERMUX_PERMISSION = "com.termux.permission.RUN_COMMAND";

    private static final int COL_BG = 0xFF07070B;
    private static final int COL_PANEL = 0xFF101019;
    private static final int COL_PANEL_STROKE = 0xFF2B2B3D;
    private static final int COL_TEXT = 0xFFF4F1FF;
    private static final int COL_MUTED = 0xFF9DA0B3;
    private static final int COL_CRIMSON = 0xFFFF2E51;
    private static final int COL_CRIMSON_DARK = 0xFFD91E40;
    private static final int COL_CRIMSON_SOFT = 0xFFFFD7DE;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final AtomicInteger connectGen = new AtomicInteger(0);

    private SharedPreferences prefs;
    private FrameLayout container;
    private WebView webView;
    private ScrollView setupView;
    private EditText urlInput;
    private Button connectBtn;
    private Button termuxBtn;
    private TextView statusView;

    private String currentOrigin;
    private ValueCallback<Uri[]> pendingFileCallback;
    private boolean destroyed;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);

        Window window = getWindow();
        window.setStatusBarColor(COL_BG);
        window.setNavigationBarColor(COL_BG);

        container = new FrameLayout(this);
        container.setBackgroundColor(COL_BG);
        setContentView(container);

        setupView = buildSetupView();
        container.addView(setupView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        String saved = prefs.getString(KEY_URL, null);
        if (saved != null) {
            urlInput.setText(saved);
            attemptConnect(saved, true);
        } else {
            urlInput.setText(DEFAULT_URL);
            setStatus("Start the Hemocut server on this phone (Termux) or on a computer, then tap Connect.");
        }
    }

    // ---------------------------------------------------------------- setup UI

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }

    private GradientDrawable rounded(int fill, int strokeColor, int radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setShape(GradientDrawable.RECTANGLE);
        d.setColor(fill);
        d.setCornerRadius(dp(radiusDp));
        if (strokeColor != 0) {
            d.setStroke(dp(1), strokeColor);
        }
        return d;
    }

    private TextView text(String value, int sizeSp, int color, boolean bold) {
        TextView tv = new TextView(this);
        tv.setText(value);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp);
        tv.setTextColor(color);
        tv.setLineSpacing(dp(4), 1f);
        if (bold) {
            tv.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        }
        return tv;
    }

    private View spacer(int heightDp) {
        View v = new View(this);
        v.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(heightDp)));
        return v;
    }

    private ScrollView buildSetupView() {
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(COL_BG);
        scroll.setFillViewport(true);

        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(26), dp(52), dp(26), dp(32));

        TextView overline = text("BLOOD ENGINE  ·  OPENCODE DIRECTOR", 11, COL_CRIMSON, true);
        overline.setLetterSpacing(0.14f);
        col.addView(overline);

        col.addView(spacer(10));

        TextView title = text("Hemocut", 40, COL_TEXT, true);
        title.setLetterSpacing(0.02f);
        col.addView(title);

        col.addView(spacer(10));

        TextView blurb = text(
                "Mobile-first AI video + 3D editor. Connect to a Hemocut studio server "
                        + "running on this phone in Termux, or on a computer on your network.",
                14, COL_MUTED, false);
        col.addView(blurb);

        col.addView(spacer(34));

        TextView label = text("SERVER URL", 11, COL_MUTED, true);
        label.setLetterSpacing(0.12f);
        col.addView(label);

        col.addView(spacer(8));

        urlInput = new EditText(this);
        urlInput.setSingleLine(true);
        urlInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        urlInput.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        urlInput.setTextColor(COL_TEXT);
        urlInput.setHintTextColor(COL_MUTED);
        urlInput.setHint(DEFAULT_URL);
        urlInput.setTypeface(Typeface.MONOSPACE);
        urlInput.setBackground(rounded(COL_PANEL, COL_PANEL_STROKE, 14));
        urlInput.setPadding(dp(14), dp(14), dp(14), dp(14));
        urlInput.setSelectAllOnFocus(false);
        col.addView(urlInput, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        col.addView(spacer(14));

        connectBtn = new Button(this);
        connectBtn.setText("Connect");
        connectBtn.setAllCaps(false);
        connectBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        connectBtn.setTextColor(Color.WHITE);
        connectBtn.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        connectBtn.setBackground(rounded(COL_CRIMSON, 0, 14));
        connectBtn.setPadding(dp(16), dp(14), dp(16), dp(14));
        connectBtn.setStateListAnimator(null);
        connectBtn.setOnClickListener(v -> attemptConnect(urlInput.getText().toString(), false));
        col.addView(connectBtn, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        col.addView(spacer(10));

        termuxBtn = new Button(this);
        termuxBtn.setText("Start server in Termux");
        termuxBtn.setAllCaps(false);
        termuxBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        termuxBtn.setTextColor(COL_CRIMSON_SOFT);
        termuxBtn.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        termuxBtn.setBackground(rounded(COL_PANEL, COL_CRIMSON, 14));
        termuxBtn.setPadding(dp(16), dp(14), dp(16), dp(14));
        termuxBtn.setStateListAnimator(null);
        termuxBtn.setOnClickListener(v -> startTermuxServer());
        col.addView(termuxBtn, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        col.addView(spacer(18));

        statusView = text("", 12, COL_MUTED, false);
        statusView.setTypeface(Typeface.MONOSPACE);
        col.addView(statusView);

        col.addView(spacer(30));

        TextView hintTitle = text("HOW TO CONNECT", 11, COL_MUTED, true);
        hintTitle.setLetterSpacing(0.12f);
        col.addView(hintTitle);

        col.addView(spacer(10));

        col.addView(text(
                "On this phone (Termux)\n"
                        + "Install Termux from F-Droid or GitHub, unpack the Hemocut phone "
                        + "bundle into ~/hemocut once, then tap “Start server in Termux”. "
                        + "The app opens when the server answers on 127.0.0.1:8787.\n\n"
                        + "From a computer (same Wi-Fi)\n"
                        + "Run “BLOODCUT_HOST=0.0.0.0 npm start” in hemocut/studio, then enter "
                        + "http://<computer-ip>:8787 here. Hemocut v0.1 has no login — use "
                        + "only trusted networks (or Tailscale/WireGuard).",
                13, COL_MUTED, false));

        col.addView(spacer(18));

        TextView footnote = text(
                "This APK is a native WebView shell for the Hemocut PWA. Editing, rendering "
                        + "and the Director run in the studio server.",
                11, 0xFF6E7186, false);
        col.addView(footnote);

        scroll.addView(col);
        return scroll;
    }

    private void setStatus(String message) {
        if (statusView != null) {
            statusView.setText(message);
        }
    }

    private void setButtonsEnabled(boolean enabled) {
        if (connectBtn != null) connectBtn.setEnabled(enabled);
        if (termuxBtn != null) termuxBtn.setEnabled(enabled);
    }

    private void showSetup() {
        if (webView != null && webView.getVisibility() == View.VISIBLE) {
            webView.onPause();
            webView.setVisibility(View.GONE);
        }
        setupView.setVisibility(View.VISIBLE);
        setButtonsEnabled(true);
        if (currentOrigin != null) {
            urlInput.setText(currentOrigin);
            setStatus("Connected to " + currentOrigin);
        }
    }

    // ------------------------------------------------------------ server check

    private static String normalizeUrl(String raw) {
        if (raw == null) return "";
        String s = raw.trim();
        if (s.isEmpty()) return "";
        if (!s.contains("://")) {
            s = "http://" + s;
        }
        int hash = s.indexOf('#');
        if (hash >= 0) s = s.substring(0, hash);
        while (s.endsWith("/")) s = s.substring(0, s.length() - 1);
        return s;
    }

    private static String originOf(String url) {
        try {
            URL u = new URL(url);
            int port = u.getPort();
            String scheme = u.getProtocol().toLowerCase(Locale.ROOT);
            String host = u.getHost().toLowerCase(Locale.ROOT);
            if (port == -1) {
                return scheme + "://" + host;
            }
            return scheme + "://" + host + ":" + port;
        } catch (Exception e) {
            return null;
        }
    }

    private static boolean isHealthy(String baseUrl) {
        HttpURLConnection conn = null;
        try {
            URL u = new URL(baseUrl + "/api/health");
            conn = (HttpURLConnection) u.openConnection();
            conn.setConnectTimeout(2500);
            conn.setReadTimeout(3500);
            conn.setUseCaches(false);
            conn.setRequestProperty("Accept", "application/json");
            if (conn.getResponseCode() != 200) return false;
            InputStream in = conn.getInputStream();
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0 && out.size() < 64 * 1024) {
                out.write(buf, 0, n);
            }
            in.close();
            String body = out.toString("UTF-8");
            return body.contains("\"ok\":true") && body.contains("hemocut");
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void attemptConnect(String raw, boolean silent) {
        final String url = normalizeUrl(raw);
        if (url.isEmpty()) {
            setStatus("Enter a server URL, e.g. " + DEFAULT_URL);
            return;
        }
        final String origin = originOf(url);
        if (origin == null || !(url.startsWith("http://") || url.startsWith("https://"))) {
            setStatus("That doesn't look like an http(s) URL: " + raw);
            return;
        }
        final int gen = connectGen.incrementAndGet();
        urlInput.setText(url);
        setButtonsEnabled(false);
        if (!silent || setupView.getVisibility() == View.VISIBLE) {
            setStatus("Checking " + url + " …");
        }
        io.execute(() -> {
            boolean ok = isHealthy(url);
            main.post(() -> {
                if (destroyed || gen != connectGen.get()) return;
                setButtonsEnabled(true);
                if (ok) {
                    prefs.edit().putString(KEY_URL, url).apply();
                    openWeb(url);
                } else if (silent) {
                    setStatus("No server at " + url + " yet.");
                } else {
                    setStatus("Could not reach " + url
                            + "\n\nIs the Hemocut server running and on the same network?");
                }
            });
        });
    }

    // --------------------------------------------------------------- WebView

    private void openWeb(String url) {
        if (webView == null) {
            webView = buildWebView();
            container.addView(webView, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
        currentOrigin = originOf(url);
        setupView.setVisibility(View.GONE);
        hideKeyboard();
        webView.setVisibility(View.VISIBLE);
        webView.onResume();
        webView.loadUrl(url);
    }

    private void hideKeyboard() {
        InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (imm != null && urlInput != null) {
            imm.hideSoftInputFromWindow(urlInput.getWindowToken(), 0);
        }
    }

    private WebView buildWebView() {
        WebView w = new WebView(this);
        w.setBackgroundColor(COL_BG);

        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setAllowFileAccess(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " HemocutAPK/0.1");

        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(debuggable);

        w.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(Locale.ROOT);
                if (scheme.equals("http") || scheme.equals("https")) {
                    if (sameOrigin(u)) return false;
                    openExternal(u, "");
                    return true;
                }
                if (scheme.equals("blob") || scheme.equals("data") || scheme.equals("about")
                        || scheme.equals("javascript")) {
                    return false;
                }
                openExternal(u, "Open link");
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                // no-op: the PWA paints immediately; setup is already hidden
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                                        WebResourceError error) {
                if (request.isForMainFrame() && !destroyed) {
                    String desc = error == null ? "" : String.valueOf(error.getDescription());
                    showSetup();
                    setStatus("Lost connection to " + currentOrigin
                            + (desc.isEmpty() ? "" : " (" + desc + ")")
                            + ".\nTap Connect to retry.");
                }
            }
        });

        w.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (pendingFileCallback != null) {
                    pendingFileCallback.onReceiveValue(null);
                }
                pendingFileCallback = callback;
                Intent intent;
                try {
                    intent = params.createIntent();
                } catch (Exception e) {
                    intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.setType("*/*");
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                }
                try {
                    startActivityForResult(intent, REQ_FILE);
                } catch (ActivityNotFoundException e) {
                    pendingFileCallback = null;
                    callback.onReceiveValue(null);
                    toast("No file picker available on this device");
                }
                return true;
            }

            @Override
            public void onPermissionRequest(android.webkit.PermissionRequest request) {
                request.deny();
            }
        });

        w.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition,
                                        String mimetype, long contentLength) {
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    // Hand the export URL to the system browser so its
                    // Content-Disposition: attachment header saves the file to Downloads.
                    try {
                        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(i);
                        toast("Opening download in your browser");
                    } catch (ActivityNotFoundException e) {
                        toast("No browser available to download this file");
                    }
                } else {
                    toast("This download can't be saved from the in-app viewer; open Hemocut in Chrome for it");
                }
            }
        });

        return w;
    }

    private boolean sameOrigin(Uri u) {
        if (currentOrigin == null) return false;
        try {
            URL base = new URL(currentOrigin);
            int port = u.getPort();
            if (port == -1) {
                port = "https".equalsIgnoreCase(u.getScheme()) ? 443 : 80;
            }
            int basePort = base.getPort();
            if (basePort == -1) {
                basePort = "https".equalsIgnoreCase(base.getProtocol()) ? 443 : 80;
            }
            return base.getProtocol().equalsIgnoreCase(u.getScheme())
                    && base.getHost().equalsIgnoreCase(u.getHost())
                    && basePort == port;
        } catch (Exception e) {
            return false;
        }
    }

    private void openExternal(Uri uri, String fallbackLabel) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, uri);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            toast(fallbackLabel.isEmpty() ? "No app can open that link" : fallbackLabel + " failed");
        }
    }

    private void toast(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }

    // ------------------------------------------------------------ Termux start

    private void startTermuxServer() {
        if (getPackageManager().getLaunchIntentForPackage(TERMUX_PACKAGE) == null) {
            setStatus("Termux is not installed.\n\nInstall Termux from F-Droid or GitHub releases, "
                    + "unpack the Hemocut phone bundle into ~/hemocut, then tap "
                    + "“Start server in Termux” again.");
            return;
        }
        if (checkSelfPermission(TERMUX_PERMISSION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{TERMUX_PERMISSION}, REQ_TERMUX_PERM);
            return;
        }
        dispatchTermuxStart();
    }

    private void openTermuxFallback(String prefix) {
        Intent termuxLaunch = getPackageManager().getLaunchIntentForPackage(TERMUX_PACKAGE);
        if (termuxLaunch == null) {
            setStatus("Termux is not installed.");
            return;
        }
        try {
            termuxLaunch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(termuxLaunch);
            setStatus((prefix == null || prefix.isEmpty() ? "" : prefix + "\n\n")
                    + "In Termux run:\nsh ~/hemocut/start-hemocut.sh\n\n"
                    + "Then switch back here and tap Connect. To let this app start the server "
                    + "for you, enable allow-external-apps=true in ~/.termux/termux.properties "
                    + "and restart Termux.");
        } catch (Exception e) {
            setStatus("Could not open Termux: " + e.getMessage());
        }
    }

    private void dispatchTermuxStart() {
        final String url = normalizeUrl(urlInput.getText().toString());
        final String target = url.isEmpty() || url.equals(DEFAULT_URL) ? DEFAULT_URL : url;
        final int gen = connectGen.incrementAndGet();

        boolean dispatched = false;
        try {
            Intent run = new Intent("com.termux.RUN_COMMAND");
            run.setClassName(TERMUX_PACKAGE, "com.termux.app.RunCommandService");
            run.putExtra("com.termux.RUN_COMMAND_PATH", TERMUX_SH);
            run.putExtra("com.termux.RUN_COMMAND_ARGUMENTS", new String[]{TERMUX_START_SCRIPT, "--no-open"});
            run.putExtra("com.termux.RUN_COMMAND_BACKGROUND", true);
            run.putExtra("com.termux.RUN_COMMAND_SESSION_ACTION", "0");
            startService(run);
            dispatched = true;
        } catch (Exception e) {
            dispatched = false;
        }

        if (!dispatched) {
            openTermuxFallback("Couldn't ask Termux to start the server automatically.");
            return;
        }

        setButtonsEnabled(false);
        setStatus("Starting Hemocut in Termux…\nWaiting for " + target);
        pollForServer(target, gen, 0);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions,
                                           int[] grantResults) {
        if (requestCode == REQ_TERMUX_PERM) {
            boolean granted = grantResults.length > 0
                    && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (granted) {
                dispatchTermuxStart();
            } else {
                openTermuxFallback("Hemocut isn't allowed to run Termux commands.");
            }
        }
    }

    private void pollForServer(String url, int gen, int attempt) {
        final int maxAttempts = 40; // ~60s
        io.execute(() -> {
            boolean ok = isHealthy(url);
            main.post(() -> {
                if (destroyed || gen != connectGen.get()) return;
                if (ok) {
                    setButtonsEnabled(true);
                    prefs.edit().putString(KEY_URL, url).apply();
                    urlInput.setText(url);
                    openWeb(url);
                    return;
                }
                if (attempt >= maxAttempts) {
                    setButtonsEnabled(true);
                    setStatus("Termux didn't answer on " + url + " yet.\n\nOpen Termux and check "
                            + "the server output (sh ~/hemocut/start-hemocut.sh), then tap Connect.");
                    return;
                }
                main.postDelayed(() -> {
                    if (!destroyed && gen == connectGen.get()) {
                        pollForServer(url, gen, attempt + 1);
                    }
                }, 1500);
            });
        });
    }

    // --------------------------------------------------------------- lifecycle

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            if (pendingFileCallback == null) return;
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    results = new Uri[clip.getItemCount()];
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        results[i] = clip.getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            pendingFileCallback.onReceiveValue(results);
            pendingFileCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.getVisibility() == View.VISIBLE) {
            if (webView.canGoBack()) {
                webView.goBack();
                return;
            }
            new AlertDialog.Builder(this)
                    .setTitle("Hemocut")
                    .setItems(new String[]{"Reload", "Change server", "Exit"}, (d, which) -> {
                        if (which == 0) {
                            webView.reload();
                        } else if (which == 1) {
                            showSetup();
                        } else {
                            finish();
                        }
                    })
                    .show();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onPause() {
        if (webView != null && webView.getVisibility() == View.VISIBLE) {
            webView.onPause();
        }
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null && webView.getVisibility() == View.VISIBLE) {
            webView.onResume();
        }
    }

    @Override
    protected void onDestroy() {
        destroyed = true;
        connectGen.incrementAndGet();
        if (pendingFileCallback != null) {
            pendingFileCallback.onReceiveValue(null);
            pendingFileCallback = null;
        }
        io.shutdownNow();
        main.removeCallbacksAndMessages(null);
        if (webView != null) {
            container.removeView(webView);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
