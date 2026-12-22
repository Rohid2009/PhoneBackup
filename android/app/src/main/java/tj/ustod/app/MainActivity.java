package tj.ustod.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.Insets;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.webkit.WebViewAssetLoader;

import java.io.File;

/** «Устод»: the web app from assets/www, served at an https address, plus the phone's own voice, microphone and reminders. */
public class MainActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net";
    static final String START = "https://" + HOST + "/assets/www/index.html";

    /** The owner's site; the app takes newer pages from here by itself. */
    static final String SITE = "https://ustod-app.vercel.app/";

    static final int REQ_WEB_MIC = 43;

    private WebViewAssetLoader.AssetsPathHandler assetPages;

    private WebView web;
    private FrameLayout root;
    private int topColor = 0xFF0C1145, bottomColor = 0xFF0C1145;
    private PermissionRequest pendingMic;
    private NativeBridge bridge;
    private Updater updater;
    private long lastCheck;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        root.setBackground(new BarsDrawable());
        web = new WebView(this);
        web.setBackgroundColor(0xFF0C1145);
        root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

        // Draw behind the system bars on every Android version, and keep the page clear of them and of the keyboard.
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
        } else {
            root.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
        getWindow().setStatusBarColor(0x00000000);
        getWindow().setNavigationBarColor(0x00000000);
        if (Build.VERSION.SDK_INT >= 29) {
            getWindow().setNavigationBarContrastEnforced(false);
        }
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                Insets ime = insets.getInsets(WindowInsets.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            } else {
                v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                        insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets;
        });

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);

        assetPages = new WebViewAssetLoader.AssetsPathHandler(this);
        updater = new Updater(new File(getFilesDir(), "pages"), SITE, p -> getAssets().open("www/" + p));
        updater.choose();

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .setDomain(HOST)
                .addPathHandler("/assets/", this::page)
                .build();

        bridge = new NativeBridge(this, web);
        web.addJavascriptInterface(bridge, "UstodNative");
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> askMic(request));
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) {
                }
                return true;
            }
        });

        if (state != null) web.restoreState(state);
        if (web.getUrl() == null) web.loadUrl(START);
        Reminders.schedule(this);
    }

    /** A page file: the downloaded newer one when there is one, otherwise the one inside the APK. */
    private WebResourceResponse page(String path) {
        File dir = updater.active;
        if (dir != null && path.startsWith("www/")) {
            WebResourceResponse r = new WebViewAssetLoader.InternalStoragePathHandler(this, dir).handle(path.substring(4));
            if (r != null && r.getData() != null) return r;
        }
        return assetPages.handle(path);
    }

    /** Looks for newer pages in the background, at most every 20 minutes. */
    private void lookForUpdate() {
        long now = System.currentTimeMillis();
        if (now - lastCheck < 20 * 60000L) return;
        lastCheck = now;
        new Thread(() -> {
            try {
                String v = updater.check();
                if (v != null) bridge.emitUpdate(v);
            } catch (Exception e) {
                lastCheck = 0; // no internet or an unfinished download: try again next time
            }
        }).start();
    }

    void booted() {
        updater.booted();
    }

    void applyUpdate() {
        runOnUiThread(() -> {
            updater.choose();
            web.clearCache(true);
            web.loadUrl(START);
        });
    }

    /** The page records the learner's voice itself: only our own page, and only the microphone. */
    private void askMic(PermissionRequest request) {
        boolean audio = false;
        for (String r : request.getResources()) if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) audio = true;
        if (!audio || !HOST.equals(request.getOrigin().getHost())) {
            request.deny();
            return;
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            return;
        }
        if (pendingMic != null) pendingMic.deny();
        pendingMic = request;
        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_WEB_MIC);
    }

    /** Colours behind the status bar and the navigation bar, chosen by the page; light = dark icons are needed. */
    void setBars(int top, int bottom, boolean topLight, boolean bottomLight) {
        topColor = top;
        bottomColor = bottom;
        root.invalidate();
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                int st = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS, nv = WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                c.setSystemBarsAppearance((topLight ? st : 0) | (bottomLight ? nv : 0), st | nv);
            }
        } else {
            int f = root.getSystemUiVisibility();
            f = topLight ? f | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR : f & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= 26) {
                f = bottomLight ? f | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : f & ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
            root.setSystemUiVisibility(f);
        }
    }

    private class BarsDrawable extends Drawable {
        private final Paint paint = new Paint();

        @Override
        public void draw(Canvas canvas) {
            canvas.drawColor(topColor);
            paint.setColor(bottomColor);
            int h = root.getHeight();
            canvas.drawRect(0, h - root.getPaddingBottom(), root.getWidth(), h, paint);
        }

        @Override
        public void setAlpha(int alpha) {
        }

        @Override
        public void setColorFilter(ColorFilter filter) {
        }

        @Override
        public int getOpacity() {
            return PixelFormat.OPAQUE;
        }
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == REQ_WEB_MIC) {
            PermissionRequest r = pendingMic;
            pendingMic = null;
            if (r == null) return;
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) r.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            else r.deny();
            return;
        }
        bridge.onPermission(code, results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED);
    }

    @Override
    protected void onPause() {
        super.onPause();
        bridge.pause();
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        lookForUpdate();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onDestroy() {
        bridge.shutdown();
        web.destroy();
        super.onDestroy();
    }
}
