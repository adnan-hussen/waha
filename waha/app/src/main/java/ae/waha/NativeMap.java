package ae.waha;

import android.app.Activity;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Rect;
import android.view.View;
import android.webkit.WebView;
import android.widget.FrameLayout;

import com.google.android.gms.maps.CameraUpdateFactory;
import com.google.android.gms.maps.GoogleMap;
import com.google.android.gms.maps.GoogleMapOptions;
import com.google.android.gms.maps.MapView;
import com.google.android.gms.maps.model.LatLng;
import com.google.android.libraries.places.api.Places;
import com.google.android.libraries.places.api.model.Place;
import com.google.android.libraries.places.api.model.RectangularBounds;
import com.google.android.libraries.places.api.net.SearchByTextRequest;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Arrays;

final class NativeMap {
    private final Activity activity;
    private final FrameLayout root;
    private final WebView web;
    private final FarmSync.Events events;
    private MapView view;
    private GoogleMap map;
    private JSONObject state;
    private String visibleId;
    private boolean started, resumed;

    NativeMap(Activity activity, FrameLayout root, WebView web, FarmSync.Events events) {
        this.activity=activity;
        this.root=root;
        this.web=web;
        this.events=events;
        web.setBackgroundColor(Color.TRANSPARENT);
    }

    void command(String id, String action, String payload) {
        if (!BuildConfig.MAPS_CONFIGURED || activity.isDestroyed()) return;
        try {
            if ("search".equals(action)) {
                search(id,payload);
            } else if ("hide".equals(action)) {
                if (id.equals(visibleId) && view!=null) {
                    view.setVisibility(View.INVISIBLE);
                    state=null;
                }
            } else if ("view".equals(action)) {
                visibleId=id;
                state=new JSONObject(payload);
                if (view==null) create();
                render();
            }
        } catch (Exception failure) {
            events.emit("onMapFailure",id);
        }
    }

    private void create() {
        GoogleMapOptions options = new GoogleMapOptions().liteMode(false)
                .mapToolbarEnabled(false).compassEnabled(false).zoomControlsEnabled(false);
        view=new MapView(activity,options);
        root.addView(view,0,new FrameLayout.LayoutParams(1,1));
        view.onCreate(null);
        if (started) view.onStart();
        if (resumed) view.onResume();
        view.getMapAsync(loaded -> {
            if (view==null) return;
            map=loaded;
            map.getUiSettings().setAllGesturesEnabled(false);
            render();
        });
    }

    private void render() {
        if (state==null || view==null) return;
        float density=web.getResources().getDisplayMetrics().density;
        float scale=web.getWidth()/(float)Math.max(1,state.optInt("viewport"));
        int width=Math.round((float)state.optDouble("width")*scale);
        int height=Math.round((float)state.optDouble("height")*scale);
        if (width<1 || height<1) return;
        if (view.getLayoutParams().width!=width || view.getLayoutParams().height!=height) {
            view.setLayoutParams(new FrameLayout.LayoutParams(width,height));
        }
        int top=Math.round((float)state.optDouble("top")*scale);
        view.setTranslationX((float)state.optDouble("left")*scale);
        view.setTranslationY(top);
        view.setClipBounds(new Rect(0,Math.max(0,-top),width,
                Math.min(height,Math.round((float)state.optDouble("bottom")*scale)-top)));
        view.setVisibility(View.VISIBLE);
        if (map==null) return;
        int type=state.optBoolean("street")?GoogleMap.MAP_TYPE_NORMAL:GoogleMap.MAP_TYPE_HYBRID;
        if (map.getMapType()!=type) map.setMapType(type);
        LatLng center = new LatLng(state.optDouble("lat"),state.optDouble("lng"));
        float zoom=(float)(state.optDouble("zoom")+Math.log(scale/density)/Math.log(2));
        map.moveCamera(CameraUpdateFactory.newLatLngZoom(center,zoom));
    }

    private void search(String id, String query) throws Exception {
        if (query.trim().isEmpty() || query.length()>120) throw new IllegalArgumentException();
        if (!Places.isInitialized()) {
            String key=activity.getPackageManager().getApplicationInfo(activity.getPackageName(),
                    PackageManager.GET_META_DATA).metaData.getString("com.google.android.geo.API_KEY");
            Places.initializeWithNewPlacesApiEnabled(activity.getApplicationContext(),key);
        }
        SearchByTextRequest request=SearchByTextRequest.builder(query, Arrays.asList(
                Place.Field.DISPLAY_NAME,Place.Field.FORMATTED_ADDRESS,Place.Field.LOCATION))
                .setLocationRestriction(RectangularBounds.newInstance(new LatLng(22.6,51.5),new LatLng(24.5,54.6)))
                .setMaxResultCount(12).build();
        Places.createClient(activity).searchByText(request).addOnCompleteListener(activity,task->{
            if(!task.isSuccessful()) {
                if(BuildConfig.DEBUG && task.getException() instanceof com.google.android.gms.common.api.ApiException)
                    android.util.Log.w("WahaMap","Place search status "+((com.google.android.gms.common.api.ApiException)task.getException()).getStatusCode());
                events.emit("onMapFailure",id);
                return;
            }
            JSONArray places=new JSONArray();
            for(Place place:task.getResult().getPlaces()) {
                LatLng pos=place.getLocation();
                if(pos==null || place.getDisplayName()==null) continue;
                try {
                    places.put(new JSONObject().put("lat",pos.latitude).put("lon",pos.longitude)
                            .put("name",place.getDisplayName()).put("address",place.getFormattedAddress())
                            .put("sources",place.getAttributions()==null?"":android.text.TextUtils.join(", ",place.getAttributions())));
                } catch(JSONException ignored) { }
            }
            events.emit("onPlaceResults",id,places.toString());
        });
    }

    void start(){started=true;if(view!=null)view.onStart();}
    void resume(){resumed=true;if(view!=null)view.onResume();}
    void pause(){resumed=false;if(view!=null)view.onPause();}
    void stop(){started=false;if(view!=null)view.onStop();}
    void destroy(){if(view!=null)view.onDestroy();view=null;map=null;}
}
