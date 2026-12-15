package ae.waha;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.TimeUnit;

final class SentinelClient {
    interface Source {
        JSONObject get(String path) throws Exception;
    }

    private static final String API = "https://planetarycomputer.microsoft.com/api/";
    private static final String[] BANDS = {"B02","B03","B04","B05","B06","B07","B08","B8A","B11","B12"};
    private final Source source;

    SentinelClient() { this(SentinelClient::download); }
    SentinelClient(Source source) { this.source = source; }

    private static JSONObject download(String path) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(API + path).openConnection();
        connection.setConnectTimeout(8000);
        connection.setReadTimeout(15000);
        connection.setUseCaches(false);
        connection.setInstanceFollowRedirects(false);
        connection.setRequestProperty("Accept", "application/geo+json, application/json");
        try {
            if (connection.getResponseCode() != 200) throw new IOException("Satellite service unavailable");
            try (InputStream input = connection.getInputStream()) {
                ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                byte[] chunk = new byte[8192];
                int n;
                while ((n = input.read(chunk)) != -1) {
                    if (buffer.size() + n > 512 * 1024) throw new IOException("Oversized response");
                    buffer.write(chunk, 0, n);
                }
                return new JSONObject(buffer.toString(StandardCharsets.UTF_8.name()));
            }
        } finally {
            connection.disconnect();
        }
    }

    static boolean validPoint(String key) {
        if (key == null || !key.matches("\\d{2}\\.\\d{5},\\d{2}\\.\\d{5}")) return false;
        double lon = Double.parseDouble(key.substring(0,8));
        double lat = Double.parseDouble(key.substring(9));
        return lon >= 51.5 && lon <= 54.6 && lat >= 22.6 && lat <= 24.5;
    }

    private JSONObject pixel(String key, String id, double baseline) throws Exception {
        StringBuilder path = new StringBuilder("data/v1/item/point/").append(key)
                .append("?collection=sentinel-2-l2a&item=").append(id);
        for (String band : BANDS) path.append("&assets=").append(band);
        JSONObject point = source.get(path.append("&assets=SCL").toString());
        JSONArray coords = point.getJSONArray("coordinates");
        String[] requested = key.split(",");
        for (int i=0; i<2; i++) {
            double value = coords.getDouble(i);
            if (!Double.isFinite(value) || Math.abs(value-Double.parseDouble(requested[i])) > 1e-6)
                throw new IOException("Wrong satellite pixel");
        }
        JSONArray names = point.getJSONArray("band_names"), values = point.getJSONArray("values");
        if (names.length() != values.length()) throw new IOException("Incomplete bands");
        JSONObject raw = new JSONObject();
        for (int i=0; i<names.length(); i++) {
            String name = names.getString(i).replaceFirst("_b1$", "");
            if (values.isNull(i)) return null;
            raw.put(name, values.getDouble(i));
        }
        double scl = raw.getDouble("SCL");
        if (scl != 4 && scl != 5) return null;
        JSONObject bands = new JSONObject();
        for (String band : BANDS) {
            double reflectance = (raw.getDouble(band) - (baseline >= 4 ? 1000 : 0)) / 10000;
            if (!(reflectance > 0 && reflectance <= 1.2)) return null;
            bands.put(band, reflectance);
        }
        return new JSONObject().put("bands", bands).put("scl", (int)scl).put("scene", id);
    }

    JSONObject check(String key, JSONObject saved, long now) throws Exception {
        if (!validPoint(key)) throw new IllegalArgumentException("Invalid survey point");
        JSONObject current = saved.optJSONObject("current");
        JSONObject result = new JSONObject(saved.toString()).put("attempted", now);
        SimpleDateFormat utc = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        utc.setTimeZone(TimeZone.getTimeZone("UTC"));
        utc.setLenient(false);
        String from = utc.format(now - TimeUnit.DAYS.toMillis(45));
        JSONArray items = source.get("stac/v1/search?collections=sentinel-2-l2a&bbox=" + key + "," + key
                + "&datetime=" + from + "/" + utc.format(now)
                + "&limit=16&sortby=-datetime&fields=id,properties.datetime,properties.s2:processing_baseline")
                .getJSONArray("features");
        boolean filtered = false;
        for (int i=0; i<items.length(); i++) {
            if (Thread.currentThread().isInterrupted()) throw new InterruptedException();
            JSONObject item = items.getJSONObject(i);
            JSONObject props = item.getJSONObject("properties");
            String id = item.getString("id");
            String time = props.getString("datetime").replaceFirst("\\.\\d+Z$", "Z");
            if (!id.matches("S2[A-Z]_MSIL2A_[A-Z0-9_]+") || !time.matches("\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ"))
                throw new IOException("Invalid Sentinel scene");
            long timestamp = utc.parse(time).getTime();
            if (timestamp > now || time.compareTo(from) < 0) continue;
            if (current != null && timestamp <= current.getLong("captured")) break;
            double baseline = props.getDouble("s2:processing_baseline");
            if (!Double.isFinite(baseline) || baseline <= 0) throw new IOException("Invalid processing baseline");
            JSONObject sample = pixel(key, id, baseline);
            if (sample == null) {
                filtered = true;
                continue;
            }
            sample.put("captured", timestamp);
            result.put("previous", current).put("current", sample);
            current = sample;
            break;
        }
        String status = current == null || current.getLong("captured") < now - TimeUnit.DAYS.toMillis(45)
                ? "noScene" : filtered ? "filtered" : "ready";
        return result.put("checked", now).put("status", status);
    }
}
