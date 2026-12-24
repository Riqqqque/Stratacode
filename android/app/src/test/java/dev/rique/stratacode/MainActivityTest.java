package dev.rique.stratacode;

import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Context;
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
