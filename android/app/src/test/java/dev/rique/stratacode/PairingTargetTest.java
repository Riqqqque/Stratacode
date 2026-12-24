package dev.rique.stratacode;

import org.junit.Test;
import static org.junit.Assert.*;

public class PairingTargetTest {
    @Test public void qrRoundTrip() throws Exception {
        String link = "http://192.168.1.8:3773/pair#token=sample";
        var qr = new com.google.zxing.qrcode.QRCodeWriter().encode(link,
                com.google.zxing.BarcodeFormat.QR_CODE, 256, 256);
        int[] pixels = new int[256 * 256];
        for (int i=0;i<pixels.length;i++) pixels[i]=qr.get(i%256,i/256) ? 0xff000000 : 0xffffffff;
        var source = new com.google.zxing.RGBLuminanceSource(256,256,pixels);
        var bitmap = new com.google.zxing.BinaryBitmap(new com.google.zxing.common.HybridBinarizer(source));
        var decoded = new com.google.zxing.qrcode.QRCodeReader().decode(bitmap);
        assertEquals(link, PairingTarget.parse(decoded.getText()).launchUrl());
    }

    @Test public void localAccessScope() {
        assertTrue(PairingTarget.parse("http://192.168.1.2:3773").isLocal());
        assertTrue(PairingTarget.parse("https://desk.local").isLocal());
        assertTrue(PairingTarget.parse("https://desk.example.ts.net").isLocal());
        assertFalse(PairingTarget.parse("https://desk.example").isLocal());
    }

    @Test public void directQr() {
        var t = PairingTarget.parse(" http://192.168.1.100:3773/pair#token=a%2Bb%2Fc ");
        assertEquals("http://192.168.1.100:3773", t.origin);
        assertFalse(t.encrypted);
        assertEquals(t.origin+"/pair#token=a%2Bb%2Fc", t.launchUrl());
        assertEquals(t.origin+"/", PairingTarget.parse(t.origin).launchUrl());
    }

    @Test public void privateOverlayLinksKeepTheirOwnOrigins() {
        for (String origin : new String[]{"http://100.64.0.1:3773", "https://desk.example.ts.net"}) {
            String link = origin + "/pair#token=sample";
            PairingTarget target = PairingTarget.parse(link);
            assertTrue(target.isLocal());
            assertEquals(link, target.launchUrl());
            assertEquals(origin + "/", PairingTarget.parse(target.origin).launchUrl());
            assertFalse(target.owns("https://other.example.ts.net/"));
        }
    }

    @Test public void wrapperIsDecodedExactlyOnce() {
        var t = PairingTarget.parse("t3code://pair?pairingUrl=https%3A%2F%2Fdesk.example%2Fpair%23token%3Da%252Bb");
        assertEquals("https://desk.example/pair#token=a%2Bb", t.launchUrl());
        assertTrue(t.encrypted);
    }

    @Test public void hostedLinksGoDirectlyToTheComputer() {
        var t = PairingTarget.parse("https://app.t3.codes/pair?host=https%3A%2F%2Fdesk.example%3A9443%2F&label=My+PC#token=test");
        assertEquals("https://desk.example:9443/pair#token=test", t.launchUrl());
        assertFalse(t.owns("https://app.t3.codes"));
    }

    @Test public void oldQueryBecomesFragment() {
        assertEquals("https://desk.example/pair#token=test", PairingTarget.parse("https://DESK.example:443/?token=test").launchUrl());
    }

    @Test public void sameOriginOnly() {
        var t = PairingTarget.parse("https://desk.example");
        assertTrue(t.owns("https://desk.example:443/chat/456?x=1"));
        for (var bad : new String[]{"http://desk.example","https://desk.example@other.example","https://desk.example.net","https://desk.example:8888","javascript:void(0)","file:///sdcard/","intent://app", "https://desk.example\\@other.example"})
            assertFalse(bad,t.owns(bad));
    }

    @Test public void privateRangeBoundaries() {
        for (var host : new String[]{"10.0.0.1","172.16.0.1","172.31.254.1","192.168.0.1","100.64.0.1","100.127.255.1"})
            assertFalse(PairingTarget.parse("http://"+host).encrypted);
        for (var host : new String[]{"127.0.0.1","0.0.0.0","192.169.0.1","localhost","example.net","172.32.0.1","100.63.1.1","100.128.1.1","10.00.0.1","10.255.0.256","169.254.1.1"})
            assertThrows(IllegalArgumentException.class,()->PairingTarget.parse("http://"+host));
    }

    @Test public void rejectAmbiguousOrUnrelatedTargets() {
        for (var bad : new String[]{"", "not a url","https://desk.example:0","https://desk.example:65536","file:///tmp/x","ws://desk.example", "https://app.t3.codes/pair#token=test","https://app.t3.codes/pair?host=http%3A%2F%2F10.0.0.2#token=test","https://desk.example/?host=https://other.example#token=a","https://desk.example/pair?token=a#token=b","https://desk.example/pair#token=test&token=test","https://desk.example/other","https://desk.example/pair#token=%0A", "https://desk.example/pair#token=", "t3code://other?pairingUrl=foo", "https://desk.example/pair#token="+"a".repeat(8200)})
            assertThrows(IllegalArgumentException.class,()->PairingTarget.parse(bad));
    }
}
