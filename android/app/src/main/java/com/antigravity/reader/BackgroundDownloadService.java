package com.antigravity.reader;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.webkit.CookieManager;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

public class BackgroundDownloadService extends Service {
    public static final String PREFS_NAME = "reader_bg_download_prefs";
    public static final String KEY_QUEUE = "queue_jobs";
    public static final String KEY_COMPLETED = "completed_items";
    public static final String KEY_CANCELLED = "cancelled_jobs";

    private static final String CHANNEL_ID = "reader_bg_downloads";
    private static final int NOTIF_PROGRESS_ID = 4401;
    private static final int NOTIF_DONE_ID = 4402;

    public interface ServiceEventListener {
        void onProgress(JSONObject jobSummary);
        void onBookCompleted(JSONObject completedRecord);
        void onJobFinished(String jobId, String status, String error);
    }

    private static volatile ServiceEventListener activeListener = null;

    public static void setListener(ServiceEventListener listener) {
        activeListener = listener;
    }

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Object stateLock = new Object();
    private volatile boolean isRunning = false;
    private PowerManager.WakeLock wakeLock;

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "READER:BgDownloadWakeLock");
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Notification initialNotif = buildNotification("READER", "Preparando descargas en segundo plano...", 0, true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_PROGRESS_ID, initialNotif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(NOTIF_PROGRESS_ID, initialNotif);
        }

        synchronized (stateLock) {
            if (!isRunning) {
                isRunning = true;
                worker.execute(this::processQueueLoop);
            }
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        isRunning = false;
        releaseWakeLock();
        worker.shutdownNow();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock != null && !wakeLock.isHeld()) {
                wakeLock.acquire(60 * 60 * 1000L);
            }
        } catch (Exception ignored) {}
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {}
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Descargas de Libros y Mangas",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Mantiene las descargas completas activas aunque cierres la app.");
            channel.setShowBadge(false);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification(String title, String text, int percent, boolean ongoing) {
        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int pendingFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
            ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            : PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent pi = PendingIntent.getActivity(this, 0, launchIntent, pendingFlags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(pi)
            .setOnlyAlertOnce(true)
            .setOngoing(ongoing);

        if (ongoing) {
            if (percent > 0 && percent <= 100) {
                builder.setProgress(100, percent, false);
            } else {
                builder.setProgress(100, 0, true);
            }
        } else {
            builder.setSmallIcon(android.R.drawable.stat_sys_download_done);
            builder.setAutoCancel(true);
        }

        return builder.build();
    }

    private void updateProgressNotification(String title, String text, int percent) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(NOTIF_PROGRESS_ID, buildNotification(title, text, percent, true));
        }
    }

    private void showDoneNotification(String title, String text) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(NOTIF_DONE_ID, buildNotification(title, text, 100, false));
        }
    }

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    private synchronized JSONArray readQueue() {
        try {
            String raw = prefs().getString(KEY_QUEUE, "[]");
            return new JSONArray(raw);
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    private synchronized void writeQueue(JSONArray arr) {
        prefs().edit().putString(KEY_QUEUE, arr.toString()).apply();
    }

    private synchronized boolean isCancelled(String jobId) {
        Set<String> cancelled = prefs().getStringSet(KEY_CANCELLED, new HashSet<>());
        return cancelled != null && cancelled.contains(jobId);
    }

    private synchronized void appendCompletedItem(JSONObject record) {
        try {
            String raw = prefs().getString(KEY_COMPLETED, "[]");
            JSONArray arr = new JSONArray(raw);
            arr.put(record);
            prefs().edit().putString(KEY_COMPLETED, arr.toString()).apply();
            if (activeListener != null) {
                activeListener.onBookCompleted(record);
            }
        } catch (Exception ignored) {}
    }

    private void updateJobState(String jobId, String status, int percent, String msg, int completedCh) {
        JSONArray arr = readQueue();
        JSONObject updatedSummary = null;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject obj = arr.optJSONObject(i);
            if (obj != null && jobId.equals(obj.optString("jobId"))) {
                try {
                    obj.put("status", status);
                    obj.put("progressPercent", percent);
                    obj.put("progressMessage", msg);
                    if (completedCh >= 0) obj.put("completedChapters", completedCh);
                    updatedSummary = new JSONObject(obj.toString());
                    updatedSummary.remove("chapters");
                } catch (Exception ignored) {}
                break;
            }
        }
        writeQueue(arr);
        if (updatedSummary != null && activeListener != null) {
            activeListener.onProgress(updatedSummary);
        }
    }

    private void removeFinishedOrUpdateJob(String jobId, String status, String error) {
        JSONArray arr = readQueue();
        JSONArray next = new JSONArray();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject obj = arr.optJSONObject(i);
            if (obj == null) continue;
            if (!jobId.equals(obj.optString("jobId"))) {
                next.put(obj);
            }
        }
        writeQueue(next);
        if (activeListener != null) {
            activeListener.onJobFinished(jobId, status, error);
        }
    }

    private void processQueueLoop() {
        acquireWakeLock();
        try {
            while (true) {
                JSONObject nextJob = null;
                synchronized (stateLock) {
                    JSONArray queue = readQueue();
                    for (int i = 0; i < queue.length(); i++) {
                        JSONObject j = queue.optJSONObject(i);
                        if (j != null && ("pending".equals(j.optString("status")) || "downloading".equals(j.optString("status")))) {
                            nextJob = j;
                            break;
                        }
                    }
                    if (nextJob == null) {
                        isRunning = false;
                        break;
                    }
                }

                String jobId = nextJob.optString("jobId");
                String title = nextJob.optString("title", "Obra");

                if (isCancelled(jobId)) {
                    removeFinishedOrUpdateJob(jobId, "cancelled", "Cancelado por el usuario");
                    continue;
                }

                try {
                    updateJobState(jobId, "downloading", 2, "Iniciando descarga...", 0);
                    String kind = nextJob.optString("kind", "book");
                    if ("book".equals(kind)) {
                        processBookJob(nextJob);
                    } else {
                        processMangaJob(nextJob);
                    }
                    removeFinishedOrUpdateJob(jobId, "completed", null);
                    showDoneNotification("Descarga completada", "«" + title + "» ya está listo para leer.");
                } catch (Exception err) {
                    String msg = err.getMessage() != null ? err.getMessage() : "Error en la descarga";
                    removeFinishedOrUpdateJob(jobId, "error", msg);
                    showDoneNotification("Descarga interrumpida", title + ": " + msg);
                }
            }
        } finally {
            releaseWakeLock();
            synchronized (stateLock) {
                isRunning = false;
                JSONArray rem = readQueue();
                boolean hasPending = false;
                for (int i = 0; i < rem.length(); i++) {
                    JSONObject j = rem.optJSONObject(i);
                    if (j != null && ("pending".equals(j.optString("status")) || "downloading".equals(j.optString("status")))) {
                        hasPending = true;
                        break;
                    }
                }
                if (hasPending) {
                    isRunning = true;
                    worker.execute(this::processQueueLoop);
                } else {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                        stopForeground(STOP_FOREGROUND_REMOVE);
                    } else {
                        stopForeground(true);
                    }
                    stopSelf();
                }
            }
        }
    }

    private File getStorageBaseDir() {
        File ext = getExternalFilesDir(null);
        return ext != null ? ext : getFilesDir();
    }

    private String getStorageDirType() {
        return getExternalFilesDir(null) != null ? "external" : "data";
    }

    private static String sanitizeFileName(String name) {
        if (name == null) return "archivo";
        return name.replaceAll("[\\\\/:*?\"<>|\\r\\n\\t]", "_").replaceAll("\\s+", " ").trim();
    }

    private static String sanitizeFolderName(String name) {
        String s = sanitizeFileName(name).replaceAll("\\.+$", "").trim();
        return s.isEmpty() ? "Manga_Sin_Titulo" : s;
    }

    private HttpURLConnection openFollowingRedirects(String rawUrl, String referer, int timeoutMs) throws Exception {
        String current = rawUrl;
        for (int hop = 0; hop < 7; hop++) {
            URL urlObj = new URL(current);
            String host = urlObj.getHost() != null ? urlObj.getHost().toLowerCase() : "";
            boolean isApiJsonHost = host.contains("mangadex.org")
                || host.contains("mangadex.network")
                || host.contains("gutendex.com")
                || host.contains("archive.org");

            HttpURLConnection conn = (HttpURLConnection) urlObj.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);

            if (isApiJsonHost) {
                conn.setRequestProperty("User-Agent", "READER-Android-App/1.9.1 (https://github.com/EduardoOG14/READER)");
                conn.setRequestProperty("Accept", "application/json, */*");
            } else {
                conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36");
                conn.setRequestProperty("Accept", "*/*");
                try {
                    String cookies = CookieManager.getInstance().getCookie(current);
                    if (cookies != null && !cookies.isEmpty()) {
                        conn.setRequestProperty("Cookie", cookies);
                    }
                } catch (Exception ignored) {}
            }

            if (referer != null && !referer.isEmpty()) {
                conn.setRequestProperty("Referer", referer);
            }
            int code = conn.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) throw new Exception("Redirección sin destino");
                current = new URL(urlObj, loc).toString();
                continue;
            }
            return conn;
        }
        throw new Exception("Demasiadas redirecciones");
    }

    private String httpGetString(String url, String referer) throws Exception {
        HttpURLConnection conn = openFollowingRedirects(url, referer, 20000);
        try {
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new Exception("HTTP " + code);
            }
            InputStream is = conn.getInputStream();
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = is.read(buf)) != -1) {
                baos.write(buf, 0, n);
            }
            return baos.toString("UTF-8");
        } finally {
            conn.disconnect();
        }
    }

    private byte[] httpGetBytes(String url, String referer, ProgressCallback cb) throws Exception {
        HttpURLConnection conn = openFollowingRedirects(url, referer, 25000);
        try {
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new Exception("HTTP " + code);
            }
            long total = conn.getContentLengthLong();
            InputStream is = conn.getInputStream();
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            long received = 0;
            int n;
            while ((n = is.read(buf)) != -1) {
                baos.write(buf, 0, n);
                received += n;
                if (cb != null && total > 0) {
                    cb.onBytes(received, total);
                }
            }
            return baos.toByteArray();
        } finally {
            conn.disconnect();
        }
    }

    private interface ProgressCallback {
        void onBytes(long received, long total);
    }

    private void processBookJob(JSONObject job) throws Exception {
        String jobId = job.optString("jobId");
        String title = job.optString("title", "Libro");
        String author = job.optString("author", "Autor");
        String description = job.optString("description", "");
        String coverUrl = job.optString("coverUrl", "");
        String epubUrl = job.optString("epubUrl", "");
        String fallbackUrl = job.optString("fallbackEpubUrl", "");
        JSONArray tags = job.optJSONArray("tags");

        if (epubUrl.isEmpty()) {
            throw new Exception("No hay enlace de descarga directa para este libro.");
        }

        updateProgressNotification("Descargando libro completo", title, 10);
        updateJobState(jobId, "downloading", 10, "Descargando libro completo...", 0);

        byte[] data = null;
        try {
            data = httpGetBytes(epubUrl, null, (rec, tot) -> {
                int pct = Math.min(92, Math.max(12, (int) ((rec * 80L) / tot) + 10));
                updateProgressNotification("Descargando " + title, pct + "% completado", pct);
                updateJobState(jobId, "downloading", pct, "Descargando EPUB completo (" + pct + "%)...", 0);
            });
        } catch (Exception firstErr) {
            if (!fallbackUrl.isEmpty()) {
                data = httpGetBytes(fallbackUrl, null, null);
            } else {
                throw firstErr;
            }
        }

        if (isCancelled(jobId)) throw new Exception("Cancelado");

        // Verify valid EPUB (ZIP PK magic header and minimum size)
        if (data == null || data.length < 4096 || data[0] != 0x50 || data[1] != 0x4B) {
            throw new Exception("El archivo descargado no es un EPUB completo válido.");
        }

        File baseDir = getStorageBaseDir();
        File booksDir = new File(baseDir, "Books");
        if (!booksDir.exists()) booksDir.mkdirs();

        String safeTitle = sanitizeFileName(title);
        String fileName = safeTitle + ".epub";
        File tmpFile = new File(booksDir, fileName + ".tmp");
        File outFile = new File(booksDir, fileName);

        try (FileOutputStream fos = new FileOutputStream(tmpFile)) {
            fos.write(data);
        }
        if (outFile.exists()) outFile.delete();
        if (!tmpFile.renameTo(outFile)) {
            throw new Exception("No se pudo guardar el libro en almacenamiento local.");
        }

        JSONObject completed = new JSONObject();
        completed.put("bookId", "book_" + System.currentTimeMillis());
        completed.put("jobId", jobId);
        completed.put("title", title);
        completed.put("author", author);
        completed.put("description", description);
        completed.put("format", "epub");
        completed.put("fileName", fileName);
        completed.put("nativePath", "Books/" + fileName);
        completed.put("directoryType", getStorageDirType());
        completed.put("fileSize", outFile.length());
        completed.put("totalPages", Math.max(80, (int) (outFile.length() / 2200)));
        if (!coverUrl.isEmpty()) completed.put("coverUrl", coverUrl);
        if (tags != null) completed.put("tags", tags);
        JSONArray cats = new JSONArray();
        cats.put("cat-books");
        completed.put("categoryIds", cats);
        completed.put("completedAt", System.currentTimeMillis());

        appendCompletedItem(completed);
    }

    private List<String> resolveChapterPageUrls(JSONObject ch, String defaultProvider) throws Exception {
        String pid = ch.optString("providerId", defaultProvider);
        String chId = ch.optString("id");
        String chUrl = ch.optString("url");
        String referer = ch.optString("referer");

        List<String> urls = new ArrayList<>();
        if ("mangadex".equals(pid)) {
            String jsonStr = httpGetString("https://api.mangadex.org/at-home/server/" + chId, null);
            String trimmed = jsonStr != null ? jsonStr.trim() : "";
            if (!trimmed.startsWith("{")) {
                throw new Exception("MangaDex devolvió verificación HTML temporal. Reintenta en unos segundos.");
            }
            JSONObject root = new JSONObject(trimmed);
            String baseUrl = root.optString("baseUrl");
            JSONObject chObj = root.optJSONObject("chapter");
            if (baseUrl.isEmpty() || chObj == null) {
                throw new Exception("MangaDex no devolvió páginas disponibles para el capítulo " + ch.optString("chapter"));
            }
            String hash = chObj.optString("hash");
            JSONArray files = chObj.optJSONArray("data");
            if (files == null || files.length() == 0) {
                files = chObj.optJSONArray("dataSaver");
                if (files != null) {
                    for (int i = 0; i < files.length(); i++) {
                        urls.add(baseUrl + "/data-saver/" + hash + "/" + files.getString(i));
                    }
                }
            } else {
                for (int i = 0; i < files.length(); i++) {
                    urls.add(baseUrl + "/data/" + hash + "/" + files.getString(i));
                }
            }
        } else if ("olympus".equals(pid)) {
            String html = httpGetString(chUrl, referer.isEmpty() ? "https://olympusbiblioteca.com/" : referer);
            Pattern p = Pattern.compile("https?:\\\\?/\\\\?/media\\.imagesolymp\\.xyz[^\"'\\\\\\s<>]+\\.(?:webp|jpg|jpeg|png|avif)", Pattern.CASE_INSENSITIVE);
            Matcher m = p.matcher(html);
            while (m.find()) {
                String clean = m.group().replace("\\/", "/");
                if (!clean.contains("/covers/") && !urls.contains(clean)) {
                    urls.add(clean);
                }
            }
            if (urls.isEmpty() && html.contains("/cp/cp-1.jpg")) {
                throw new Exception("Requiere verificación CAPTCHA en la app para Olympus.");
            }
        } else if ("m440".equals(pid)) {
            String html = httpGetString(chUrl, referer.isEmpty() ? "https://m440.in/" : referer);
            Pattern p = Pattern.compile("https?://[^\"'\\s<>]+/uploads/manga/[^\"'\\s<>]+/chapters/[^\"'\\s<>]+\\.(?:jpg|jpeg|png|webp|avif)", Pattern.CASE_INSENSITIVE);
            Matcher m = p.matcher(html);
            while (m.find()) {
                String u = m.group();
                if (!urls.contains(u)) urls.add(u);
            }
        }

        if (urls.isEmpty()) {
            throw new Exception("No se obtuvieron páginas para el capítulo " + ch.optString("chapter"));
        }
        return urls;
    }

    private boolean isLikelyAdUrl(String url, int pageIdx, int totalPages) {
        String low = url.toLowerCase();
        if (low.contains("discord") || low.contains("patreon") || low.contains("paypal")
            || low.contains("kofi") || low.contains("reclut") || low.contains("recruit")
            || low.contains("banner") || low.contains("credit") || low.contains("anuncio")
            || low.contains("promo")) {
            return true;
        }
        return (pageIdx == 0 || pageIdx == totalPages - 1) && low.contains("logo");
    }

    private byte[] optimizePageBytes(byte[] raw, String optimization) {
        if ("original".equals(optimization)) return raw;
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(raw, 0, raw.length, bounds);
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return raw;

            int maxWidth = "high_quality".equals(optimization) ? 1800 : 1400;
            int quality = "high_quality".equals(optimization) ? 92 : 82;

            int sample = 1;
            while ((bounds.outWidth / sample) > maxWidth * 2) {
                sample *= 2;
            }
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            Bitmap bmp = BitmapFactory.decodeByteArray(raw, 0, raw.length, opts);
            if (bmp == null) return raw;

            if (bmp.getWidth() > maxWidth) {
                int newH = Math.round((float) bmp.getHeight() * maxWidth / bmp.getWidth());
                Bitmap scaled = Bitmap.createScaledBitmap(bmp, maxWidth, newH, true);
                if (scaled != bmp) bmp.recycle();
                bmp = scaled;
            }

            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.JPEG, quality, baos);
            bmp.recycle();
            byte[] encoded = baos.toByteArray();
            return encoded.length > 0 && encoded.length < raw.length ? encoded : raw;
        } catch (Throwable t) {
            return raw;
        }
    }

    private String guessExt(String url, byte[] data) {
        if (data.length >= 4 && (data[0] & 0xFF) == 0xFF && (data[1] & 0xFF) == 0xD8) return "jpg";
        if (data.length >= 4 && (data[0] & 0xFF) == 0x89 && data[1] == 0x50) return "png";
        String low = url.toLowerCase();
        if (low.contains(".png")) return "png";
        if (low.contains(".webp")) return "webp";
        return "jpg";
    }

    private void processMangaJob(JSONObject job) throws Exception {
        String jobId = job.optString("jobId");
        String workTitle = job.optString("title", "Manga");
        String author = job.optString("author", "Autor");
        String description = job.optString("description", "");
        String coverUrl = job.optString("coverUrl", "");
        String category = job.optString("category", "manga");
        String defaultProvider = job.optString("providerId", "mangadex");
        String sourceId = job.optString("sourceId", "");
        boolean filterAds = job.optBoolean("filterAds", true);
        String optimization = job.optString("optimization", "balanced");
        JSONArray tags = job.optJSONArray("tags");
        JSONArray chapters = job.optJSONArray("chapters");

        if (chapters == null || chapters.length() == 0) {
            throw new Exception("No se especificaron capítulos para descargar.");
        }

        File baseDir = getStorageBaseDir();
        String safeFolder = sanitizeFolderName(workTitle);
        String safeWorkName = sanitizeFileName(workTitle);
        File workDir = new File(baseDir, "Mangas/" + safeFolder);
        if (!workDir.exists()) workDir.mkdirs();

        int totalChapters = chapters.length();
        for (int chIdx = 0; chIdx < totalChapters; chIdx++) {
            if (isCancelled(jobId)) throw new Exception("Cancelado");

            JSONObject ch = chapters.getJSONObject(chIdx);
            double chNum = ch.optDouble("chapter", chIdx + 1);
            String chNumDisplay = (chNum == Math.floor(chNum))
                ? String.valueOf((int) chNum)
                : String.valueOf(chNum);
            String paddedCh = (chNum == Math.floor(chNum))
                ? String.format("%03d", (int) chNum)
                : String.valueOf(chNum).replace(".", "_");

            String fileName = safeWorkName + " - Cap. " + paddedCh + ".cbz";
            File outFile = new File(workDir, fileName);
            if (outFile.exists() && outFile.length() > 2048) {
                int pct = Math.min(98, Math.round(((chIdx + 1) * 90f) / totalChapters) + 5);
                updateJobState(jobId, "downloading", pct, "Capítulo " + chNumDisplay + " ya descargado", chIdx + 1);
                continue;
            }

            updateProgressNotification(workTitle, "Cap. " + chNumDisplay + " (" + (chIdx + 1) + "/" + totalChapters + ")", Math.round((chIdx * 90f) / totalChapters) + 5);
            updateJobState(jobId, "downloading", Math.round((chIdx * 90f) / totalChapters) + 5, "Obteniendo Cap. " + chNumDisplay + " (" + (chIdx + 1) + "/" + totalChapters + ")...", chIdx);

            List<String> pageUrls = resolveChapterPageUrls(ch, defaultProvider);
            String referer = ch.optString("referer", "");

            File tmpFile = new File(workDir, fileName + ".tmp");
            int savedPages = 0;

            try (ZipOutputStream zos = new ZipOutputStream(new FileOutputStream(tmpFile))) {
                for (int pIdx = 0; pIdx < pageUrls.size(); pIdx++) {
                    if (isCancelled(jobId)) throw new Exception("Cancelado");
                    String pUrl = pageUrls.get(pIdx);
                    if (filterAds && isLikelyAdUrl(pUrl, pIdx, pageUrls.size())) {
                        continue;
                    }
                    try {
                        byte[] raw = httpGetBytes(pUrl, referer, null);
                        if (raw.length < 1500) continue;
                        byte[] finalBytes = optimizePageBytes(raw, optimization);
                        String ext = finalBytes != raw ? "jpg" : guessExt(pUrl, finalBytes);
                        String entryName = String.format("p%03d.%s", pIdx + 1, ext);
                        zos.putNextEntry(new ZipEntry(entryName));
                        zos.write(finalBytes);
                        zos.closeEntry();
                        savedPages++;
                    } catch (Exception ignored) {}

                    int pct = Math.min(97, Math.round(((chIdx + ((pIdx + 1f) / Math.max(1, pageUrls.size()))) / totalChapters) * 90f) + 5);
                    String msg = "Cap. " + chNumDisplay + ": pág. " + (pIdx + 1) + "/" + pageUrls.size();
                    updateProgressNotification(workTitle + " (" + (chIdx + 1) + "/" + totalChapters + ")", msg, pct);
                    updateJobState(jobId, "downloading", pct, msg, chIdx);
                }
            }

            if (savedPages == 0) {
                if (tmpFile.exists()) tmpFile.delete();
                continue;
            }

            if (outFile.exists()) outFile.delete();
            if (!tmpFile.renameTo(outFile)) {
                throw new Exception("No se pudo guardar " + fileName);
            }

            String chTitle = ch.optString("title", "");
            String fullTitle = (!chTitle.isEmpty() && !chTitle.equals("Capítulo " + chNumDisplay))
                ? "Cap. " + chNumDisplay + " — " + chTitle
                : workTitle + " • Cap. " + chNumDisplay;

            JSONObject completed = new JSONObject();
            completed.put("bookId", "book_" + System.currentTimeMillis() + "_" + chIdx);
            completed.put("jobId", jobId);
            completed.put("title", fullTitle);
            completed.put("author", author);
            completed.put("description", description);
            completed.put("format", "cbz");
            completed.put("fileName", fileName);
            completed.put("nativePath", "Mangas/" + safeFolder + "/" + fileName);
            completed.put("localFolder", workTitle);
            completed.put("series", workTitle);
            completed.put("seriesOrder", chNum);
            completed.put("chapterNumber", chNum);
            completed.put("directoryType", getStorageDirType());
            completed.put("fileSize", outFile.length());
            completed.put("totalPages", savedPages);
            completed.put("providerId", ch.optString("providerId", defaultProvider));
            completed.put("sourceId", ch.optString("mangaId", sourceId));
            if (!coverUrl.isEmpty()) completed.put("coverUrl", coverUrl);
            if (tags != null) completed.put("tags", tags);

            JSONArray cats = new JSONArray();
            cats.put("romance".equals(category) ? "cat-romance" : "cat-manga");
            if ("romance".equals(category)) cats.put("cat-manga");
            completed.put("categoryIds", cats);
            completed.put("completedAt", System.currentTimeMillis());

            appendCompletedItem(completed);
        }
    }
}
