package dev.rique.stratacode;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Only a stable release with a published APK in this repository can offer an update. */
final class AndroidRelease {
    private static final String REPO = "Riqqqque/Stratacode";
    static final String RELEASES = "https://github.com/" + REPO + "/releases";
    private static final String APK = "Stratacode-Android.apk";
    private static final Pattern VERSION = Pattern.compile("(?:0|[1-9][0-9]{0,8})(?:\\.(?:0|[1-9][0-9]{0,8})){2}");
    private static final int MAX_BYTES = 256 * 1024;
    final String version;
    final String download;

    private AndroidRelease(String version) {
        this.version = version;
        this.download = RELEASES + "/download/v" + version + "/" + APK;
    }

    static AndroidRelease check() throws IOException, JSONException {
        URL endpoint = new URL("https://api.github.com/repos/" + REPO + "/releases/latest");
        HttpsURLConnection request = (HttpsURLConnection) endpoint.openConnection();
        try {
            request.setRequestProperty("Accept", "application/vnd.github+json");
            request.setRequestProperty("User-Agent", "Stratacode-Android");
            request.setInstanceFollowRedirects(false);
            request.setUseCaches(false);
            request.setConnectTimeout(8000);
            request.setReadTimeout(8000);
            if (request.getResponseCode() != 200) throw new IOException("Release unavailable");
            try (InputStream stream = request.getInputStream()) {
                return parse(stream, BuildConfig.VERSION_NAME);
            }
        } finally {
            request.disconnect();
        }
    }

    // A null result means that this install is already current. Invalid responses are errors.
    static AndroidRelease parse(InputStream stream, String installed) throws IOException, JSONException {
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        byte[] buffer = new byte[4096];
        for (int count; (count = stream.read(buffer)) != -1;) {
            if (Thread.currentThread().isInterrupted() || body.size() + count > MAX_BYTES)
                throw new IOException("Release check stopped");
            body.write(buffer, 0, count);
        }
        JSONObject result = new JSONObject(new String(body.toByteArray(), StandardCharsets.UTF_8));
        String tag = result.getString("tag_name");
        if (!Boolean.FALSE.equals(result.get("draft")) || !Boolean.FALSE.equals(result.get("prerelease"))
                || !tag.startsWith("v") || !VERSION.matcher(tag.substring(1)).matches()
                || !VERSION.matcher(installed).matches())
            throw new IOException("Unexpected release");
        AndroidRelease release = new AndroidRelease(tag.substring(1));
        String[] latest = release.version.split("\\.");
        String[] current = installed.split("\\.");
        for (int i = 0; i < 3; i++) {
            int comparison = Integer.compare(Integer.parseInt(latest[i]), Integer.parseInt(current[i]));
            if (comparison < 0) return null;
            if (comparison == 0) continue;
            JSONArray assets = result.getJSONArray("assets");
            for (int j = 0; j < assets.length(); j++) {
                JSONObject asset = assets.getJSONObject(j);
                if (APK.equals(asset.opt("name")) && "uploaded".equals(asset.opt("state"))
                        && asset.optLong("size") > 0 && release.download.equals(asset.opt("browser_download_url")))
                    return release;
            }
            throw new IOException("No matching Android package");
        }
        return null;
    }
}
