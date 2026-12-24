package dev.rique.stratacode;

import java.io.UnsupportedEncodingException;
import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/** Keeps the single-use credential separate from the only value saved on the phone. */
final class PairingTarget {
    final String origin;
    final String hostLabel;
    final boolean encrypted;
    private final String credential;

    private PairingTarget(String origin, String credential) {
        this.origin = origin;
        this.hostLabel = URI.create(origin).getRawAuthority();
        this.encrypted = origin.startsWith("https://");
        this.credential = credential;
    }

    boolean isLocal() {
        String host = URI.create(origin).getHost();
        return privateAddress(host) || host.endsWith(".local") || host.endsWith(".lan")
                || host.endsWith(".ts.net") || !host.contains(".");
    }

    String launchUrl() {
        if (credential.isEmpty()) return origin + "/";
        try {
            return origin + "/pair#token=" + URLEncoder.encode(credential, "UTF-8");
        } catch (UnsupportedEncodingException impossible) {
            throw new AssertionError(impossible);
        }
    }

    boolean owns(String url) {
        try {
            return origin.equals(originOf(URI.create(url)));
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    static PairingTarget parse(String text) {
        require(text != null && text.length() <= 8192);
        URI uri = URI.create(text.trim());
        if ("t3code".equalsIgnoreCase(uri.getScheme())) {
            require("pair".equals(uri.getRawAuthority()) && uri.getRawFragment() == null &&
                    ("".equals(uri.getRawPath()) || "/".equals(uri.getRawPath())));
            Map<String,String> wrapper = params(uri.getRawQuery());
            require(wrapper.size() == 1 && wrapper.containsKey("pairingUrl"));
            uri = URI.create(wrapper.get("pairingUrl"));
        }
        String origin = originOf(uri);
        require(validPath(uri.getRawPath()));
        Map<String,String> query = params(uri.getRawQuery());
        Map<String,String> hash = params(uri.getRawFragment());
        boolean hosted = "https://app.t3.codes".equals(origin);
        if (hosted) {
            String host = query.remove("host");
            query.remove("label");
            require(host != null);
            URI target = URI.create(host);
            require(target.getRawQuery() == null && target.getRawFragment() == null &&
                    ("".equals(target.getRawPath()) || "/".equals(target.getRawPath())));
            origin = originOf(target);
            require(origin.startsWith("https://") && !origin.equals("https://app.t3.codes"));
        }
        String token = hash.remove("token");
        if (token == null) token = query.remove("token");
        require(hash.isEmpty() && query.isEmpty());
        if (token != null) {
            require(!token.trim().isEmpty() && token.length() <= 4096);
            for (int i=0;i<token.length();i++) require(!Character.isISOControl(token.charAt(i)));
        } else {
            require(!hosted);
        }
        return new PairingTarget(origin, token == null ? "" : token);
    }

    private static boolean validPath(String path) {
        return "".equals(path) || "/".equals(path) || "/pair".equals(path) || "/pair/".equals(path);
    }

    private static String originOf(URI uri) {
        require(uri.getHost() != null && uri.getRawUserInfo() == null &&
                uri.getRawAuthority() != null && !uri.getRawAuthority().contains("%"));
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        String scheme = uri.getScheme();
        boolean secure = "https".equalsIgnoreCase(scheme);
        require(secure || ("http".equalsIgnoreCase(scheme) && privateAddress(host)));
        require(!host.equals("localhost") && !host.endsWith(".localhost") && !host.endsWith(".")
                && !host.startsWith("127.") && !host.equals("[::1]") && !host.equals("0.0.0.0"));
        int port = uri.getPort();
        require(port == -1 || (port > 0 && port <= 65535));
        require(uri.getRawAuthority().equalsIgnoreCase(host + (port == -1 ? "" : ":" + port)));
        boolean defaultPort = port == -1 || port == (secure ? 443 : 80);
        return (secure ? "https://" : "http://") + host + (defaultPort ? "" : ":" + port);
    }

    private static boolean privateAddress(String host) {
        String[] parts = host.split("\\.", -1);
        if (parts.length != 4) return false;
        int[] bytes = new int[4];
        for (int i=0;i<parts.length;i++) {
            if (!parts[i].matches("0|[1-9][0-9]{0,2}")) return false;
            bytes[i] = Integer.parseInt(parts[i]);
            if (bytes[i] > 255) return false;
        }
        return bytes[0] == 10 || (bytes[0] == 192 && bytes[1] == 168)
                || (bytes[0] == 172 && bytes[1] >= 16 && bytes[1] <= 31)
                || (bytes[0] == 100 && bytes[1] >= 64 && bytes[1] <= 127);
    }

    private static Map<String,String> params(String raw) {
        Map<String,String> out = new HashMap<>();
        if (raw == null || raw.isEmpty()) return out;
        try {
            for (String pair : raw.split("&",-1)) {
                int sep = pair.indexOf('=');
                require(sep > 0);
                String key = URLDecoder.decode(pair.substring(0, sep),"UTF-8");
                require(!out.containsKey(key));
                out.put(key, URLDecoder.decode(pair.substring(sep + 1),"UTF-8"));
            }
            return out;
        } catch (UnsupportedEncodingException impossible) {
            throw new AssertionError(impossible);
        }
    }

    private static void require(boolean ok) {
        if (!ok) throw new IllegalArgumentException("Invalid pairing address");
    }
}
