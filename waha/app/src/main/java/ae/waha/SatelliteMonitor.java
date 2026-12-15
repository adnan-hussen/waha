package ae.waha;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.util.LruCache;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.concurrent.TimeUnit;

public final class SatelliteMonitor extends JobService {
    private static final int JOB = 713;
    private static final long INTERVAL = TimeUnit.HOURS.toMillis(1);
    private static final String FARM = "scheduled";
    private static final LruCache<String, String> spots = new LruCache<>(32);
    private static final Object[] locks = {new Object(), new Object(), new Object(), new Object()};
    private volatile Thread worker;

    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences("sentinel2_v1", MODE_PRIVATE);
    }

    static void schedule(Context context, String json) {
        try {
            JSONArray points = new JSONArray(json);
            if (points.length() > 5) return;
            for (int i=0; i<points.length(); i++) {
                if (!SentinelClient.validPoint(points.getString(i))) return;
            }
            JobScheduler scheduler = context.getSystemService(JobScheduler.class);
            SharedPreferences prefs = store(context);
            if (points.length() == 0) {
                prefs.edit().remove(FARM).apply();
                spots.evictAll();
                scheduler.cancel(JOB);
                return;
            }
            if (json.equals(prefs.getString(FARM, "")) && scheduler.getPendingJob(JOB) != null) return;
            prefs.edit().putString(FARM, json).apply();
            scheduler.schedule(new JobInfo.Builder(JOB, new ComponentName(context, SatelliteMonitor.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(INTERVAL)
                    .setPersisted(true)
                    .build());
        } catch (JSONException ignored) {
        }
    }

    static JSONObject read(Context context, String key) {
        if (!SentinelClient.validPoint(key)) return new JSONObject();
        String raw = store(context).getString(key, null);
        if (raw == null) raw = spots.get(key);
        try {
            if (raw != null) return new JSONObject(raw);
        } catch (JSONException ignored) {}
        return new JSONObject();
    }

    static JSONObject refresh(Context context, String key, boolean force) {
        if (!SentinelClient.validPoint(key)) return new JSONObject();
        synchronized (locks[key.hashCode() & 3]) {
            JSONObject saved = read(context, key);
            long now = System.currentTimeMillis();
            long age = now - saved.optLong("attempted", 0);
            long cooldown = "error".equals(saved.optString("status")) ? TimeUnit.MINUTES.toMillis(5) : INTERVAL;
            if (!force && age >= 0 && age < cooldown) return saved;
            JSONObject result;
            try {
                result = new SentinelClient().check(key, saved, now);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                return saved;
            } catch (Exception unavailable) {
                result = saved;
                try {
                    result.put("attempted", now).put("status", "error");
                } catch (JSONException ignored) {}
            }
            SharedPreferences prefs = store(context);
            if (prefs.getString(FARM, "").contains(JSONObject.quote(key)) || prefs.contains(key)) {
                prefs.edit().putString(key, result.toString()).apply();
                spots.remove(key);
            } else {
                spots.put(key, result.toString());
            }
            return result;
        }
    }

    @Override public boolean onStartJob(JobParameters params) {
        worker = new Thread(() -> {
            try {
                String farm = store(this).getString(FARM, "[]");
                JSONArray points = new JSONArray(farm);
                for (int i=0; i<points.length(); i++) {
                    if (worker != Thread.currentThread() || !farm.equals(store(this).getString(FARM, ""))) break;
                    refresh(this, points.getString(i), false);
                }
            } catch (JSONException ignored) {
            } finally {
                if (worker == Thread.currentThread()) jobFinished(params, false);
            }
        }, "waha-monitor");
        worker.start();
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        Thread running = worker;
        worker = null;
        if (running != null) running.interrupt();
        return true;
    }
}
