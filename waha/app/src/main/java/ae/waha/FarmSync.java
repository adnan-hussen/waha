package ae.waha;

import android.content.Context;

import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.firestore.DocumentReference;
import com.google.firebase.firestore.FieldValue;
import com.google.firebase.firestore.FirebaseFirestore;
import com.google.firebase.firestore.ListenerRegistration;
import com.google.firebase.firestore.MetadataChanges;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.Map;

final class FarmSync {
    interface Events { void emit(String method, String... args); }
    private final Context context;
    private final Events events;
    private ListenerRegistration listener;
    private String owner, monitoring;
    private final Map<String,Long> uploaded = new HashMap<>();

    FarmSync(Context context, Events events) {
        this.context = context;
        this.events = events;
    }

    private boolean active(String uid) {
        if (uid == null || !uid.equals(owner)) return false;
        FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
        return user != null && !user.isAnonymous() && uid.equals(user.getUid());
    }

    private DocumentReference current() {
        return FirebaseFirestore.getInstance().collection("users").document(owner)
                .collection("farms").document("current");
    }

    void stop() {
        if (listener != null) listener.remove();
        listener = null;
        owner = monitoring = null;
        uploaded.clear();
    }

    void watch(String uid) {
        stop();
        owner = uid;
        if (!active(uid)) { stop(); return; }
        listener = current().addSnapshotListener(MetadataChanges.INCLUDE, (snap, error) -> {
            if (!active(uid)) return;
            if (error != null || snap == null) {
                events.emit("onFarmSync", uid, "error", "");
                return;
            }
            if (snap.getMetadata().hasPendingWrites()) {
                events.emit("onFarmSync", uid, "pending", "");
                return;
            }
            if (!snap.exists() && snap.getMetadata().isFromCache()) return;
            String data = snap.exists() ? new JSONObject(snap.getData()).toString() : "";
            events.emit("onFarmSync", uid, snap.getMetadata().isFromCache() ? "cached" : "ready", data);
        });
    }

    void save(String uid, String json) {
        if (!active(uid)) return;
        try {
            JSONObject obj = new JSONObject(json);
            Map<String,Object> data = new HashMap<>();
            data.put("version", 1);
            for (String field : new String[]{"farmId","name","crop","irrigation"})
                data.put(field, obj.getString(field));
            JSONObject area = obj.optJSONObject("personal");
            Map<String,Object> pin = null;
            if (area != null) {
                pin = new HashMap<>();
                for (String field : new String[]{"lat","lon","radius","name","crop","irrigation"})
                    pin.put(field, area.get(field));
            }
            data.put("personal", pin);
            data.put("updated", FieldValue.serverTimestamp());
            current().set(data).addOnFailureListener(e -> {
                if (active(uid)) events.emit("onFarmSync", uid, "error", "");
            });
        } catch (JSONException invalid) {
            events.emit("onFarmSync", uid, "error", "");
        }
    }

    private DocumentReference observation(String key) {
        return FirebaseFirestore.getInstance().collection("users").document(owner)
                .collection("observations").document(key);
    }

    void monitor(String keys) {
        String uid = owner;
        if (!active(uid) || keys.equals(monitoring)) return;
        monitoring = keys;
        try {
            JSONArray points = new JSONArray(keys);
            if (points.length()>5) return;
            for (int i=0; i<points.length(); i++) {
                String key=points.getString(i);
                if (!SentinelClient.validPoint(key)) continue;
                uploaded.remove(key);
                observation(key).get().addOnSuccessListener(snapshot -> {
                    if (!active(uid) || !keys.equals(monitoring)) return;
                    JSONObject local = SatelliteMonitor.read(context,key);
                    try {
                        String raw = snapshot.getString("scenes");
                        JSONObject remote = raw==null ? new JSONObject() : new JSONObject(raw);
                        long time = captured(remote);
                        if (time > System.currentTimeMillis()) time = 0;
                        uploaded.put(key,time);
                        if (time>0 && time>=captured(local)) {
                            events.emit("onSatellite",key,raw);
                            return;
                        }
                        JSONObject previous = local.optJSONObject("previous");
                        if (time>0 && (previous==null || time>previous.optLong("captured"))) {
                            local.put("previous",remote.getJSONObject("current"));
                            events.emit("onSatellite",key,local.toString());
                        }
                        publish(key,local);
                    } catch (JSONException ignored) { uploaded.put(key,0L); }
                }).addOnFailureListener(error -> {
                    if (active(uid) && keys.equals(monitoring)) monitoring=null;
                });
            }
        } catch (JSONException ignored) { }
    }

    private long captured(JSONObject data) {
        JSONObject scene=data.optJSONObject("current");
        return scene==null ? 0 : scene.optLong("captured");
    }

    void publish(String key, JSONObject data) {
        String uid=owner;
        long time=captured(data);
        if (!active(uid) || monitoring==null || !monitoring.contains(JSONObject.quote(key))
                || time<=uploaded.getOrDefault(key,Long.MAX_VALUE)) return;
        uploaded.put(key,time);
        Map<String,Object> doc = new HashMap<>();
        doc.put("scenes",data.toString());
        doc.put("updated",FieldValue.serverTimestamp());
        observation(key).set(doc).addOnFailureListener(error -> {
            if (active(uid)) uploaded.replace(key,time,0L);
        });
    }
}
