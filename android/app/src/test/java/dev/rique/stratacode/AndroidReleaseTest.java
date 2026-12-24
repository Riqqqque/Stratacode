package dev.rique.stratacode;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=35)
public class AndroidReleaseTest {
    private static final String JSON = """
            {"tag_name":"v0.5.10","draft":false,"prerelease":false,"assets":[
              {"name":"Stratacode-Windows-x64.zip"},
              {"name":"Stratacode-Android.apk","state":"uploaded","size":1234,
               "browser_download_url":"https://github.com/Riqqqque/Stratacode/releases/download/v0.5.10/Stratacode-Android.apk"}
            ]}""";

    private AndroidRelease parse(String body, String current) throws IOException, JSONException {
        return AndroidRelease.parse(new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)), current);
    }

    @Test public void newerStableReleaseUsesExactApk() throws Exception {
        AndroidRelease update = parse(JSON, "0.5.9");
        assertEquals("0.5.10", update.version);
        assertEquals("https://github.com/Riqqqque/Stratacode/releases/download/v0.5.10/Stratacode-Android.apk",
                update.download);
        assertNotNull(parse(JSON, "0.4.99"));
    }

    @Test public void neverOffersReinstallOrDowngrade() throws Exception {
        assertNull(parse(JSON, "0.5.10"));
        assertNull(parse(JSON, "0.6.0"));
        assertNull(parse(JSON, "1.0.0"));
    }

    @Test public void rejectsIncompleteOrUnexpectedDownloads() {
        for (String body : new String[]{
                JSON.replace("github.com", "github.com.example"),
                JSON.replace("https://", "http://"),
                JSON.replace("Riqqqque", "different-owner"),
                JSON.replace("download/v0.5.10", "download/v0.5.9"),
                JSON.replace("Android.apk", "Android.zip"),
                JSON.replace("1234", "0"),
                JSON.replace("uploaded", "starter"),
                JSON.replace("\"draft\":false", "\"draft\":true"),
                JSON.replace("\"prerelease\":false", "\"prerelease\":true"),
                JSON.replace("0.5.10", "0.5.10-beta.1"),
                JSON.replace("0.5.10", "0.5.9999999999999"),
                JSON.replace("0.5.10", "0.5.10/../../other")})
            assertThrows(IOException.class, () -> parse(body, "0.5.8"));
    }

    @Test public void malformedAndOversizeResponsesDoNotMeanCurrent() {
        assertThrows(JSONException.class, () -> parse("<html>", "0.5.8"));
        assertThrows(IOException.class, () -> AndroidRelease.parse(
                new ByteArrayInputStream(new byte[256 * 1024 + 1]), "0.5.8"));
    }
}
