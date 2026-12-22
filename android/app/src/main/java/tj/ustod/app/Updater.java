package tj.ustod.app;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Iterator;

/**
 * Keeps the pages of the app fresh without a new APK. It downloads the changed files of a newer version from the
 * owner's own site, checks every file against its SHA-256, and only then lets the app use them. If a new version
 * does not start, the app goes back to the pages inside the APK. Plain Java, so it can be tested on a computer.
 */
class Updater {
    /** Raise it when the pages need something new from the Java side. */
    static final int NATIVE = 1;

    interface Assets {
        InputStream open(String path) throws IOException;
    }

    private final File base;
    private final String site;
    private final Assets assets;

    /** Folder with the downloaded pages in use now, or null while the pages from the APK are used. */
    volatile File active;
    private volatile long activeN;
    private boolean busy;

    Updater(File base, String site, Assets assets) {
        this.base = base;
        this.site = site;
        this.assets = assets;
    }

    /** Chooses which pages to show; called once when the app opens and when the learner accepts an update. */
    synchronized void choose() {
        long bundled = 0;
        try {
            bundled = new JSONObject(text(assets.open("version.json"))).getLong("n");
        } catch (Exception ignored) {
        }
        active = null;
        activeN = bundled;
        long n = number("ready");
        if (n <= bundled) {
            wipe(0);
            return;
        }
        long tries = number("trying") == n ? number("tries") : 0;
        if (tries >= 3) { // it was opened three times and never reported that it started
            put("bad", n);
            put("ready", 0);
            put("trying", 0);
            wipe(0);
            return;
        }
        File d = new File(base, "v" + n);
        if (!new File(d, "index.html").isFile()) return;
        put("trying", n);
        put("tries", tries + 1);
        active = d;
        activeN = n;
        wipe(n);
    }

    /** The page has started, so this version is good. */
    synchronized void booted() {
        put("trying", 0);
    }

    /** Looks for a newer version and downloads it. Returns its name when it is ready, otherwise null. */
    String check() throws Exception {
        synchronized (this) {
            if (busy) return null;
            busy = true;
        }
        try {
            JSONObject v = new JSONObject(new String(get("version.json?t=" + System.currentTimeMillis(), 1 << 20), StandardCharsets.UTF_8));
            long n = v.getLong("n");
            if (n <= activeN || n == number("bad") || v.getInt("native") > NATIVE) return null;
            if (n == number("ready")) return v.getString("v");
            JSONObject files = v.getJSONObject("files");
            if (!files.has("index.html")) return null;
            File tmp = new File(base, "tmp"), out = new File(base, "v" + n);
            delete(tmp);
            for (Iterator<String> it = files.keys(); it.hasNext(); ) {
                String p = it.next(), sha = files.getString(p);
                if (!p.matches("[A-Za-z0-9_-][A-Za-z0-9._-]*(/[A-Za-z0-9_-][A-Za-z0-9._-]*)*")) throw new IOException("bad name");
                byte[] b = current(p);
                if (b == null || !sha.equals(sha(b))) b = get(p + "?v=" + sha.substring(0, 12), 20 << 20);
                if (!sha.equals(sha(b))) throw new IOException("bad file " + p);
                File f = new File(tmp, p);
                f.getParentFile().mkdirs();
                try (FileOutputStream o = new FileOutputStream(f)) {
                    o.write(b);
                }
            }
            delete(out);
            if (!tmp.renameTo(out)) throw new IOException("rename");
            put("trying", 0);
            put("ready", n);
            return v.getString("v");
        } finally {
            synchronized (this) {
                busy = false;
            }
        }
    }

    private byte[] current(String p) {
        File a = active;
        try {
            return bytes(a != null && new File(a, p).isFile() ? new FileInputStream(new File(a, p)) : assets.open(p), 20 << 20);
        } catch (Exception e) {
            return null;
        }
    }

    private byte[] get(String path, int max) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(site + path).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setInstanceFollowRedirects(false);
        try {
            if (c.getResponseCode() != 200) throw new IOException("http " + c.getResponseCode());
            return bytes(c.getInputStream(), max);
        } finally {
            c.disconnect();
        }
    }

    private static byte[] bytes(InputStream in, int max) throws IOException {
        try (InputStream i = in) {
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            byte[] b = new byte[16384];
            for (int k; (k = i.read(b)) > 0; ) {
                o.write(b, 0, k);
                if (o.size() > max) throw new IOException("too big");
            }
            return o.toByteArray();
        }
    }

    private static String text(InputStream in) throws IOException {
        return new String(bytes(in, 1 << 20), StandardCharsets.UTF_8);
    }

    static String sha(byte[] b) throws Exception {
        StringBuilder s = new StringBuilder();
        for (byte x : MessageDigest.getInstance("SHA-256").digest(b)) s.append(Character.forDigit((x >> 4) & 15, 16)).append(Character.forDigit(x & 15, 16));
        return s.toString();
    }

    private long number(String key) {
        try {
            return Long.parseLong(text(new FileInputStream(new File(base, key))).trim());
        } catch (Exception e) {
            return 0;
        }
    }

    private void put(String key, long n) {
        base.mkdirs();
        try (FileOutputStream o = new FileOutputStream(new File(base, key))) {
            o.write(Long.toString(n).getBytes(StandardCharsets.UTF_8));
        } catch (IOException ignored) {
        }
    }

    /** Removes old downloaded versions, keeping version n. */
    private void wipe(long keep) {
        File[] all = base.listFiles();
        if (all != null) for (File f : all) if (f.isDirectory() && f.getName().startsWith("v") && !f.getName().equals("v" + keep)) delete(f);
    }

    private static void delete(File f) {
        File[] all = f.listFiles();
        if (all != null) for (File x : all) delete(x);
        f.delete();
    }
}
