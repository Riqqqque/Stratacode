package dev.rique.stratacode;

import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.*;
import android.widget.*;
import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.journeyapps.barcodescanner.ScanContract;
import com.journeyapps.barcodescanner.ScanOptions;
import com.google.zxing.client.android.Intents;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

public final class MainActivity extends ComponentActivity {
    private SharedPreferences prefs;
    private FrameLayout browser;
    private View setup;
    private EditText address;
    private TextView header, error;
    private ProgressBar loading;
    private WebView web;
    private final Handler recovery = new Handler(Looper.getMainLooper());
    private int attempts;
    private boolean reconnecting, stopped;
    private final Runnable markStable = () -> attempts = 0;
    private volatile PairingTarget active;
    private PairingTarget awaitingPermission;
    private final ActivityResultLauncher<String> localAccess =
            registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> {
                PairingTarget pending = awaitingPermission;
                awaitingPermission = null;
                if (pending == null) return;
                if (granted) connect(pending);
                else showError(R.string.lan_permission);
            });
    private ValueCallback<Uri[]> pendingFiles;
    private boolean clearing;
    private final ExecutorService updates = Executors.newSingleThreadExecutor();
    private AlertDialog updateDialog;

    private final ActivityResultLauncher<ScanOptions> scan =
            registerForActivityResult(new ScanContract(), result -> {
                if (result.getContents() != null) review(result.getContents());
                else if (result.getOriginalIntent() != null &&
                        result.getOriginalIntent().getBooleanExtra(Intents.Scan.MISSING_CAMERA_PERMISSION, false))
                    showError(R.string.camera_error);
            });
    private final ActivityResultLauncher<Intent> picker =
            registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
                Uri[] uris = WebChromeClient.FileChooserParams.parseResult(result.getResultCode(), result.getData());
                ArrayList<Uri> safe = new ArrayList<>();
                if (uris != null) for (Uri uri : uris) {
                    if (uri != null && "content".equals(uri.getScheme())) safe.add(uri);
                }
                finishFiles(safe.isEmpty() ? null : safe.toArray(new Uri[0]));
            });

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        setContentView(R.layout.main);
        View root = findViewById(R.id.root);
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            var pad = insets.getInsets(WindowInsetsCompat.Type.systemBars() |
                    WindowInsetsCompat.Type.ime() | WindowInsetsCompat.Type.displayCutout());
            v.setPadding(pad.left, pad.top, pad.right, pad.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        prefs = getSharedPreferences("workspace", MODE_PRIVATE);
        browser = findViewById(R.id.browser);
        setup = findViewById(R.id.setup);
        address = findViewById(R.id.address);
        error = findViewById(R.id.error);
        header = findViewById(R.id.header);
        loading = findViewById(R.id.loading);
        findViewById(R.id.scan).setOnClickListener(v -> scan.launch(new ScanOptions()
                .setDesiredBarcodeFormats(ScanOptions.QR_CODE).setBeepEnabled(false)
                .setOrientationLocked(false).setPrompt(getString(R.string.scan_prompt))));
        findViewById(R.id.connect).setOnClickListener(v -> review(address.getText().toString()));
        address.setOnEditorActionListener((v, action, event) -> {
            if (action != EditorInfo.IME_ACTION_GO) return false;
            review(v.getText().toString());
            return true;
        });
        findViewById(R.id.options).setOnClickListener(this::showMenu);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (web != null && web.canGoBack()) web.goBack();
                else if (web != null || reconnecting) showSetup(0);
                else finish();
            }
        });
        PairingTarget saved = savedTarget();
        if (saved == null) showSetup(0);
        else connect(saved);
    }

    private PairingTarget savedTarget() {
        try {
            String saved = prefs.getString("origin", "");
            PairingTarget parsed = PairingTarget.parse(saved);
            return parsed.origin.equals(saved) ? parsed : null;
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }

    private void review(String link) {
        if (clearing) return;
        PairingTarget target;
        try {
            target = PairingTarget.parse(link);
        } catch (IllegalArgumentException e) {
            showError(R.string.bad_link);
            return;
        }
        error.setVisibility(View.GONE);
        new AlertDialog.Builder(this).setTitle(R.string.review)
                .setMessage(target.origin + "\n\n" + getString(target.encrypted ?
                        R.string.secure_notice : R.string.local_notice))
                .setNegativeButton(android.R.string.cancel, null)
                .setPositiveButton(R.string.continue_label, (dialog, which) -> {
                    address.setText("");
                    getSystemService(InputMethodManager.class).hideSoftInputFromWindow(address.getWindowToken(), 0);
                    connect(target);
                }).show();
    }

    private void connect(PairingTarget target) {
        attempts = 0;
        if (android.os.Build.VERSION.SDK_INT >= 37 && target.isLocal() &&
                checkSelfPermission(android.Manifest.permission.ACCESS_LOCAL_NETWORK)
                        != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            showSetup(0);
            awaitingPermission = target;
            localAccess.launch(android.Manifest.permission.ACCESS_LOCAL_NETWORK);
            return;
        }
        PairingTarget saved = savedTarget();
        if (saved != null && !saved.origin.equals(target.origin)) clearWorkspace(() -> open(target));
        else open(target);
    }

    private void showError(int text) {
        error.setText(text);
        error.setVisibility(View.VISIBLE);
    }

    private void showSetup(int problem) {
        disposeBrowser();
        header.setText(R.string.app_name);
        setup.setVisibility(View.VISIBLE);
        loading.setVisibility(View.GONE);
        error.setVisibility(View.GONE);
        ((TextView)findViewById(R.id.title)).setText(problem == 0 ? R.string.welcome_title : R.string.failed);
        ((TextView)findViewById(R.id.intro)).setText(problem == 0 ? R.string.welcome_copy : problem);
        PairingTarget saved = savedTarget();
        Button resume = findViewById(R.id.resume);
        resume.setVisibility(saved == null ? View.GONE : View.VISIBLE);
        if (saved != null) {
            resume.setText(getString(R.string.saved, saved.hostLabel));
            resume.setOnClickListener(v -> connect(saved));
        }
    }

    private void showMenu(View anchor) {
        PopupMenu popup = new PopupMenu(this, anchor);
        if (web != null) {
            popup.getMenu().add(R.string.reload).setOnMenuItemClickListener(item -> {
                if (web != null) web.reload();
                return true;
            });
            popup.getMenu().add(R.string.pair_another).setOnMenuItemClickListener(item -> {
                showSetup(0);
                return true;
            });
        }
        if (savedTarget() != null) popup.getMenu().add(R.string.forget).setOnMenuItemClickListener(item -> {
            new AlertDialog.Builder(this).setTitle(R.string.forget).setMessage(R.string.forget_message)
                    .setNegativeButton(android.R.string.cancel, null)
                    .setPositiveButton(R.string.forget, (dialog, which) -> clearWorkspace(() -> showSetup(0))).show();
            return true;
        });
        popup.getMenu().add(R.string.check_updates).setOnMenuItemClickListener(item -> {
            checkUpdates();
            return true;
        });
        popup.getMenu().add(R.string.about).setOnMenuItemClickListener(item -> {
            new AlertDialog.Builder(this).setTitle(R.string.about)
                    .setMessage(getString(R.string.credits, BuildConfig.VERSION_NAME))
                    .setPositiveButton(android.R.string.ok, null).setNeutralButton(R.string.license,
                        (dialog, which) -> external(Uri.parse("https://www.apache.org/licenses/LICENSE-2.0"))).show();
            return true;
        });
        popup.show();
    }

    private void checkUpdates() {
        if (updateDialog != null && updateDialog.isShowing()) return;
        AlertDialog progress = new AlertDialog.Builder(this).setTitle(R.string.check_updates)
                .setMessage(getString(R.string.checking_updates, BuildConfig.VERSION_NAME))
                .setNegativeButton(android.R.string.cancel, null).create();
        updateDialog = progress;
        progress.show();
        Future<?> task = updates.submit(() -> {
            try {
                AndroidRelease release = AndroidRelease.check();
                runOnUiThread(() -> showUpdateResult(progress, release, false));
            } catch (java.io.IOException | org.json.JSONException | SecurityException e) {
                runOnUiThread(() -> showUpdateResult(progress, null, true));
            }
        });
        progress.setOnDismissListener(dialog -> task.cancel(true));
    }

    private void showUpdateResult(AlertDialog progress, AndroidRelease release, boolean failed) {
        if (isDestroyed() || isFinishing() || !progress.isShowing() || updateDialog != progress) return;
        progress.dismiss();
        AlertDialog.Builder result = new AlertDialog.Builder(this).setTitle(R.string.check_updates);
        if (failed) {
            result.setMessage(R.string.update_failed)
                    .setNegativeButton(android.R.string.cancel, null)
                    .setPositiveButton(R.string.view_releases,
                            (dialog, which) -> external(Uri.parse(AndroidRelease.RELEASES)));
        } else if (release == null) {
            result.setMessage(getString(R.string.up_to_date, BuildConfig.VERSION_NAME))
                    .setPositiveButton(android.R.string.ok, null);
        } else {
            result.setMessage(getString(R.string.update_ready, release.version, BuildConfig.VERSION_NAME))
                    .setNegativeButton(android.R.string.cancel, null)
                    .setPositiveButton(R.string.download_update,
                            (dialog, which) -> external(Uri.parse(release.download)));
        }
        updateDialog = result.show();
    }

    private void clearWorkspace(Runnable after) {
        if (clearing) return;
        clearing = true;
        if (web != null) web.clearCache(true);
        disposeBrowser();
        prefs.edit().clear().apply();
        WebStorage.getInstance().deleteAllData();
        CookieManager.getInstance().removeAllCookies(ignored -> {
            clearing = false;
            if (!isFinishing() && !isDestroyed()) after.run();
        });
    }

    @SuppressLint("SetJavaScriptEnabled") // Stratacode is a web client. No JavaScript bridge is installed.
    private void open(PairingTarget target) {
        if (clearing || isFinishing() || isDestroyed()) return;
        disposeBrowser();
        active = PairingTarget.parse(target.origin);
        prefs.edit().putString("origin", active.origin).apply();
        setup.setVisibility(View.GONE);
        header.setText(active.hostLabel);
        loading.setVisibility(View.VISIBLE);
        loading.setProgress(0);
        WebView view = new WebView(this);
        web = view;
        view.setSaveEnabled(false);
        view.setBackgroundColor(getColor(R.color.canvas));
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setGeolocationEnabled(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, false);
        view.setWebViewClient(new Client());
        view.setWebChromeClient(new Chrome());
        browser.addView(view, new FrameLayout.LayoutParams(-1,-1));
        view.loadUrl(target.launchUrl());
    }

    private void reconnect(int problem) {
        if (attempts >= 3 || stopped || clearing || isFinishing() || isDestroyed()) {
            showSetup(problem);
            return;
        }
        // Only reopen the origin. Never reload a pairing URL or resubmit a form.
        PairingTarget target = active;
        disposeBrowser();
        reconnecting = true;
        int delay = 1000 << attempts++;
        header.setText(getString(R.string.reconnecting, attempts));
        loading.setVisibility(View.VISIBLE);
        loading.setProgress(0);
        recovery.postDelayed(() -> {
            if (reconnecting && !stopped && !isFinishing() && !isDestroyed()) open(target);
        }, delay);
    }

    private void external(Uri url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, R.string.no_browser, Toast.LENGTH_SHORT).show();
        }
    }

    private final class Client extends WebViewClient {
        private int problem;
        @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
            Uri uri = request.getUrl();
            PairingTarget target = active;
            if ((request.isForMainFrame() || "http".equalsIgnoreCase(uri.getScheme()))
                    && (target == null || !target.owns(uri.toString()))) {
                return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",
                        java.util.Collections.emptyMap(),new java.io.ByteArrayInputStream(new byte[0]));
            }
            return null;
        }

        @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
            if (v != web) return true;
            Uri url = request.getUrl();
            if (active.owns(url.toString())) return false;
            if (request.isForMainFrame() && request.hasGesture() && "https".equals(url.getScheme())
                    && url.getUserInfo() == null && url.getHost() != null) {
                new AlertDialog.Builder(MainActivity.this).setTitle(R.string.external)
                        .setMessage(url.getHost()).setNegativeButton(android.R.string.cancel,null)
                        .setPositiveButton(android.R.string.ok,(dialog,which)->external(url)).show();
            } else if (request.isForMainFrame()) {
                Toast.makeText(MainActivity.this, R.string.blocked, Toast.LENGTH_SHORT).show();
            }
            return true;
        }

        @Override public void onPageStarted(WebView v, String url, Bitmap icon) {
            if (v != web) return;
            recovery.removeCallbacks(markStable);
            if (!active.owns(url)) {
                v.stopLoading();
                fail(v, R.string.blocked);
                return;
            }
            loading.setVisibility(View.VISIBLE);
        }

        @Override public void onPageFinished(WebView v, String url) {
            if (v != web || problem != 0) return;
            if (active.owns(url) && attempts > 0) recovery.postDelayed(markStable, 30_000);
            loading.setVisibility(View.GONE);
            if (active.owns(url) && "/".equals(Uri.parse(url).getPath())) v.clearHistory();
            CookieManager.getInstance().flush();
        }

        @Override public void onReceivedError(WebView v, WebResourceRequest request, WebResourceError error) {
            if (!request.isForMainFrame()) return;
            int code = error.getErrorCode();
            if (code == ERROR_CONNECT || code == ERROR_HOST_LOOKUP || code == ERROR_TIMEOUT || code == ERROR_IO)
                transientFailure(v, request);
            else fail(v, code == ERROR_FAILED_SSL_HANDSHAKE ? R.string.tls_error : R.string.offline_hint);
        }

        @Override public void onReceivedHttpError(WebView v, WebResourceRequest request, WebResourceResponse response) {
            if (!request.isForMainFrame()) return;
            int status = response.getStatusCode();
            if (status == 502 || status == 503 || status == 504) transientFailure(v, request);
            else fail(v, R.string.offline_hint);
        }

        private void transientFailure(WebView v, WebResourceRequest request) {
            if (v != web || problem != 0) return;
            if (!"GET".equals(request.getMethod()) || !active.launchUrl().equals(request.getUrl().toString())) {
                fail(v, R.string.offline_hint);
                return;
            }
            problem = R.string.reconnecting;
            browser.post(() -> { if (v == web && problem == R.string.reconnecting) reconnect(R.string.offline_hint); });
        }

        @Override public void onReceivedSslError(WebView v, SslErrorHandler handler, SslError error) {
            handler.cancel();
            if (v == web && !active.owns(error.getUrl())) return;
            fail(v, R.string.tls_error);
        }

        @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
            if (v == web) {
                pendingFiles = null;
                if (problem == 0 || problem == R.string.reconnecting) reconnect(R.string.renderer_error);
                else showSetup(problem);
            }
            return true;
        }

        private void fail(WebView v, int message) {
            if (v != web || problem == R.string.tls_error) return;
            problem = message;
            browser.post(() -> { if (v == web) showSetup(problem); });
        }
    }

    private final class Chrome extends WebChromeClient {
        @Override public void onProgressChanged(WebView v, int progress) {
            if (v == web) loading.setProgress(progress);
        }

        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> result, FileChooserParams params) {
            if (v != web || pendingFiles != null || v.getUrl() == null || !active.owns(v.getUrl())) return false;
            pendingFiles = result;
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,
                            params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            try {
                picker.launch(intent);
                return true;
            } catch (ActivityNotFoundException e) {
                pendingFiles = null;
                Toast.makeText(MainActivity.this, R.string.select_error, Toast.LENGTH_SHORT).show();
                return false;
            }
        }
    }

    private void finishFiles(Uri[] results) {
        var callback = pendingFiles;
        pendingFiles = null;
        if (callback != null) callback.onReceiveValue(results);
    }

    private void disposeBrowser() {
        recovery.removeCallbacksAndMessages(null);
        reconnecting = false;
        finishFiles(null);
        if (web == null) return;
        WebView old = web;
        web = null;
        active = null;
        browser.removeView(old);
        old.destroy();
    }

    @Override protected void onPause() {
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        stopped = false;
        if (web != null) web.onResume();
    }

    @Override protected void onStop() {
        stopped = true;
        if (reconnecting) showSetup(R.string.offline_hint);
        super.onStop();
    }

    @Override protected void onDestroy() {
        if (updateDialog != null) updateDialog.dismiss();
        updates.shutdownNow();
        disposeBrowser();
        super.onDestroy();
    }
}
