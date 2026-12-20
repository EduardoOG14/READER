package com.antigravity.reader;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashSet;
import java.util.Set;

@CapacitorPlugin(
    name = "BackgroundDownload",
    permissions = {
        @Permission(
            alias = "notifications",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        )
    }
)
public class BackgroundDownloadPlugin extends Plugin {

    @Override
    public void load() {
        super.load();
        BackgroundDownloadService.setListener(new BackgroundDownloadService.ServiceEventListener() {
            @Override
            public void onProgress(JSONObject jobSummary) {
                try {
                    notifyListeners("bgDownloadProgress", JSObject.fromJSONObject(jobSummary));
                } catch (Exception ignored) {}
            }

            @Override
            public void onBookCompleted(JSONObject completedRecord) {
                try {
                    notifyListeners("bgBookCompleted", JSObject.fromJSONObject(completedRecord));
                } catch (Exception ignored) {}
            }

            @Override
            public void onJobFinished(String jobId, String status, String error) {
                JSObject evt = new JSObject();
                evt.put("jobId", jobId);
                evt.put("status", status);
                if (error != null) evt.put("error", error);
                notifyListeners("bgJobFinished", evt);
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        BackgroundDownloadService.setListener(null);
        super.handleOnDestroy();
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(BackgroundDownloadService.PREFS_NAME, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void enqueueJob(PluginCall call) {
        String jobJsonStr = call.getString("jobJson");
        if (jobJsonStr == null || jobJsonStr.isEmpty()) {
            call.reject("jobJson es obligatorio");
            return;
        }

        // Request Android 13+ notification permission if missing (non-blocking for download start)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
                requestPermissionForAlias("notifications", call, "onNotificationPermResult");
            }
        }

        try {
            JSONObject newJob = new JSONObject(jobJsonStr);
            String jobId = newJob.getString("jobId");

            synchronized (BackgroundDownloadPlugin.class) {
                String raw = prefs().getString(BackgroundDownloadService.KEY_QUEUE, "[]");
                JSONArray queue = new JSONArray(raw);
                queue.put(newJob);

                Set<String> cancelled = new HashSet<>(
                    prefs().getStringSet(BackgroundDownloadService.KEY_CANCELLED, new HashSet<>())
                );
                cancelled.remove(jobId);

                prefs().edit()
                    .putString(BackgroundDownloadService.KEY_QUEUE, queue.toString())
                    .putStringSet(BackgroundDownloadService.KEY_CANCELLED, cancelled)
                    .apply();
            }

            Intent svcIntent = new Intent(getContext(), BackgroundDownloadService.class);
            ContextCompat.startForegroundService(getContext(), svcIntent);

            JSObject ret = new JSObject();
            ret.put("started", true);
            ret.put("jobId", jobId);
            if (!call.isSaved()) {
                call.resolve(ret);
            }
        } catch (Exception e) {
            if (!call.isSaved()) {
                call.reject("Error al encolar descarga en segundo plano: " + e.getMessage());
            }
        }
    }

    @PermissionCallback
    private void onNotificationPermResult(PluginCall call) {
        // Resolve gracefully whether granted or denied so download proceeds either way
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("notifications") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void cancelJob(PluginCall call) {
        String jobId = call.getString("jobId");
        if (jobId == null || jobId.isEmpty()) {
            call.resolve();
            return;
        }
        synchronized (BackgroundDownloadPlugin.class) {
            Set<String> cancelled = new HashSet<>(
                prefs().getStringSet(BackgroundDownloadService.KEY_CANCELLED, new HashSet<>())
            );
            cancelled.add(jobId);
            prefs().edit().putStringSet(BackgroundDownloadService.KEY_CANCELLED, cancelled).apply();
        }
        call.resolve();
    }

    @PluginMethod
    public void getQueueStatus(PluginCall call) {
        try {
            String raw = prefs().getString(BackgroundDownloadService.KEY_QUEUE, "[]");
            JSONArray queue = new JSONArray(raw);
            JSArray out = new JSArray();
            for (int i = 0; i < queue.length(); i++) {
                JSONObject obj = queue.optJSONObject(i);
                if (obj != null) {
                    JSONObject summary = new JSONObject(obj.toString());
                    summary.remove("chapters");
                    out.put(JSObject.fromJSONObject(summary));
                }
            }
            JSObject ret = new JSObject();
            ret.put("jobs", out);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("jobs", new JSArray());
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void consumeCompletedBooks(PluginCall call) {
        try {
            JSONArray completed;
            synchronized (BackgroundDownloadPlugin.class) {
                String raw = prefs().getString(BackgroundDownloadService.KEY_COMPLETED, "[]");
                completed = new JSONArray(raw);
                if (completed.length() > 0) {
                    prefs().edit().putString(BackgroundDownloadService.KEY_COMPLETED, "[]").apply();
                }
            }
            JSArray out = new JSArray();
            for (int i = 0; i < completed.length(); i++) {
                JSONObject obj = completed.optJSONObject(i);
                if (obj != null) {
                    out.put(JSObject.fromJSONObject(obj));
                }
            }
            JSObject ret = new JSObject();
            ret.put("items", out);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("items", new JSArray());
            call.resolve(ret);
        }
    }
}
