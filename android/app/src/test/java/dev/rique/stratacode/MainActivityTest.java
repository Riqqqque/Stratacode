package dev.rique.stratacode;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.view.View;
import android.webkit.WebView;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.TextView;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowAlertDialog;

import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=35, qualifiers="w360dp-h780dp")
public class MainActivityTest {
    private static final String HOME = "https://desk.example/";

    private FrameLayout connect(MainActivity activity, String url) {
        ((EditText)activity.findViewById(R.id.address)).setText(url);
        activity.findViewById(R.id.connect).performClick();
        ShadowAlertDialog.getLatestAlertDialog().getButton(DialogInterface.BUTTON_POSITIVE).performClick();
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idle();
        return activity.findViewById(R.id.browser);
    }

    private static void advance(int seconds) {
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idleFor(seconds, java.util.concurrent.TimeUnit.SECONDS);
    }

    @Test public void crashReopensOnlyRootAndStopsAfterThreeRapidFailures() {
        try (var controller = Robolectric.buildActivity(MainActivity.class).setup()) {
            var frame = connect(controller.get(), HOME + "pair#token=sample");
            for (int i = 0; i < 3; i++) {
                WebView old = (WebView)frame.getChildAt(0);
                var client = old.getWebViewClient();
                assertTrue(client.onRenderProcessGone(old, null));
                assertEquals(0, frame.getChildCount());
                advance(1 << i);
                WebView current = (WebView)frame.getChildAt(0);
                assertNotSame(old, current);
                assertEquals(HOME, Shadows.shadowOf(current).getLastLoadedUrl());
                client.onRenderProcessGone(old, null);
                assertSame(current, frame.getChildAt(0));
                current.getWebViewClient().onPageFinished(current, HOME);
            }
            WebView last = (WebView)frame.getChildAt(0);
            last.getWebViewClient().onRenderProcessGone(last, null);
            advance(10);
            assertEquals(0, frame.getChildCount());
            assertEquals(View.VISIBLE, controller.get().findViewById(R.id.resume).getVisibility());
        }
    }

    private void httpError(WebView web, int status) {
        httpError(web, status, "GET", HOME);
    }

    private void httpError(WebView web, int status, String method, String url) {
        var request = new WebResourceRequest() {
            public Uri getUrl() { return Uri.parse(url); }
            public boolean isForMainFrame() { return true; }
            public boolean isRedirect() { return false; }
            public boolean hasGesture() { return false; }
            public String getMethod() { return method; }
            public java.util.Map<String,String> getRequestHeaders() { return java.util.Collections.emptyMap(); }
        };
        web.getWebViewClient().onReceivedHttpError(web, request, new WebResourceResponse(
                "text/plain", "utf-8", status, "Unavailable", java.util.Collections.emptyMap(), null));
    }

    @Test public void transientOutageRecoversAndAuthenticationErrorStopsRetries() {
        try (var controller = Robolectric.buildActivity(MainActivity.class).setup()) {
            var frame = connect(controller.get(), HOME);
            var old = (WebView)frame.getChildAt(0);
            httpError(old, 503);
            httpError(old, 503);
            Shadows.shadowOf(android.os.Looper.getMainLooper()).idle();
            assertEquals(0, frame.getChildCount());
            advance(1);
            assertEquals(1, frame.getChildCount());
            var next = (WebView)frame.getChildAt(0);
            assertNotSame(old, next);
            httpError(next, 401);
            advance(10);
            assertEquals(0, frame.getChildCount());
            assertEquals(View.VISIBLE, controller.get().findViewById(R.id.setup).getVisibility());
        }
    }

    @Test public void neverReplayFormOrPairingRequests() {
        for (String method : new String[]{"POST", "GET"}) {
            try (var controller = Robolectric.buildActivity(MainActivity.class).setup()) {
                String url = method.equals("GET") ? HOME + "pair#token=sample" : HOME;
                var frame = connect(controller.get(), url);
                httpError((WebView)frame.getChildAt(0), 503, method, url);
                advance(10);
                assertEquals(0, frame.getChildCount());
                assertEquals(View.VISIBLE, controller.get().findViewById(R.id.setup).getVisibility());
            }
        }
    }

    @Test public void backCancelsRecovery() {
        try (var controller = Robolectric.buildActivity(MainActivity.class).setup()) {
            var frame = connect(controller.get(), HOME);
            var old = (WebView)frame.getChildAt(0);
            old.getWebViewClient().onRenderProcessGone(old, null);
            controller.get().getOnBackPressedDispatcher().onBackPressed();
            advance(10);
            assertEquals(0, frame.getChildCount());
            assertEquals(View.VISIBLE, controller.get().findViewById(R.id.setup).getVisibility());
        }
    }

    @Test public void backgroundingCancelsDelayedReopen() {
        try (var controller = Robolectric.buildActivity(MainActivity.class).setup()) {
            var frame = connect(controller.get(), HOME);
            var old = (WebView)frame.getChildAt(0);
            old.getWebViewClient().onRenderProcessGone(old, null);
            controller.pause().stop();
            advance(10);
            assertEquals(0, frame.getChildCount());
            assertEquals(View.VISIBLE, controller.get().findViewById(R.id.resume).getVisibility());
        }
    }

    @Test public void invalidCodeStaysInSetup() {
        try (var controller = Robolectric.buildActivity(MainActivity.class).setup()) {
            var activity = controller.get();
            ((EditText)activity.findViewById(R.id.address)).setText("javascript:void(0)");
            activity.findViewById(R.id.connect).performClick();
            assertEquals(View.VISIBLE,activity.findViewById(R.id.error).getVisibility());
            assertEquals(0,((FrameLayout)activity.findViewById(R.id.browser)).getChildCount());
        }
    }

    @Test public void pairOnceThenRestartWithoutToken() {
        var controller = Robolectric.buildActivity(MainActivity.class).setup();
        var activity = controller.get();
        String url = "http://192.168.1.100:3773/pair#token=sample";
        var address = (EditText)activity.findViewById(R.id.address);
        address.setText(url);
        activity.findViewById(R.id.connect).performClick();
        var frame = (FrameLayout)activity.findViewById(R.id.browser);
        assertEquals(0,frame.getChildCount());
        AlertDialog review = ShadowAlertDialog.getLatestAlertDialog();
        assertTrue(review.isShowing());
        review.getButton(DialogInterface.BUTTON_POSITIVE).performClick();
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idle();
        var web = (WebView)frame.getChildAt(0);
        assertEquals(url,Shadows.shadowOf(web).getLastLoadedUrl());
        assertFalse(web.getSettings().getAllowFileAccess());
        assertFalse(web.getSettings().getAllowContentAccess());
        assertTrue(web.getSettings().getJavaScriptEnabled());
        assertTrue(web.getSettings().getDomStorageEnabled());
        assertEquals("",address.getText().toString());
        var prefs = activity.getSharedPreferences("workspace",Context.MODE_PRIVATE);
        assertEquals(1,prefs.getAll().size());
        assertEquals("http://192.168.1.100:3773",prefs.getString("origin",""));
        controller.pause().stop().destroy();
        try (var next = Robolectric.buildActivity(MainActivity.class).setup()) {
            var reopened = (FrameLayout)next.get().findViewById(R.id.browser);
            assertEquals("http://192.168.1.100:3773/",Shadows.shadowOf((WebView)reopened.getChildAt(0)).getLastLoadedUrl());
            next.get().getOnBackPressedDispatcher().onBackPressed();
            assertEquals(View.VISIBLE,next.get().findViewById(R.id.setup).getVisibility());
            assertEquals(View.VISIBLE,next.get().findViewById(R.id.resume).getVisibility());
        }
    }

    @Test @Config(qualifiers="w320dp-h580dp")
    public void cancelNeverOpensConnection() {
        try (var controller = Robolectric.buildActivity(MainActivity.class).setup()) {
            var activity = controller.get();
            ((TextView)activity.findViewById(R.id.address)).setText("https://desk.example/");
            activity.findViewById(R.id.connect).performClick();
            ShadowAlertDialog.getLatestAlertDialog().getButton(DialogInterface.BUTTON_NEGATIVE).performClick();
            Shadows.shadowOf(android.os.Looper.getMainLooper()).idle();
            assertEquals(0,((FrameLayout)activity.findViewById(R.id.browser)).getChildCount());
            assertTrue(activity.getSharedPreferences("workspace",Context.MODE_PRIVATE).getAll().isEmpty());
        }
    }
}
