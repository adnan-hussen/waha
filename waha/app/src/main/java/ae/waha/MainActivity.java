package ae.waha;

import android.Manifest;
import android.annotation.SuppressLint;
import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.annotation.NonNull;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialException;

import com.google.android.libraries.identity.googleid.GetGoogleIdOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import com.google.firebase.FirebaseApp;
import com.google.firebase.auth.AuthCredential;
import com.google.firebase.auth.EmailAuthProvider;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.GoogleAuthProvider;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends ComponentActivity {

    private static final int REQ_LOCATION = 101;
    private static final int REQ_AUDIO = 102;

    private WebView screen;
    private FarmSync farmSync;
    private NativeMap nativeMap;

    private void emit(String name, String... values) {
        StringBuilder args=new StringBuilder();
        for (String value:values) {
            if (args.length()>0) args.append(',');
            args.append(JSONObject.quote(value));
        }
        evalJs("window."+name+" && window."+name+"("+args+")");
    }
    private final ExecutorService ioPool = Executors.newCachedThreadPool();

    private final ExecutorService satellitePool = Executors.newFixedThreadPool(2);

    private boolean firebaseReady = false;
    private FirebaseAuth firebaseAuth;

    private LocationManager locationManager;
    private LocationListener locationListener;

    private SpeechRecognizer speechRecognizer;
    private String pendingVoiceLang = "en";
    private String voiceRequestId;

    private MediaPlayer mediaPlayer;
    private TextToSpeech nativeTts;
    private boolean nativeTtsReady = false;
    private volatile String activeAudioRequestId = "";

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        locationManager = (LocationManager) getSystemService(LOCATION_SERVICE);

        initFirebaseSafely();
        farmSync=new FarmSync(this,this::emit);
        initNativeTts();

        screen = new WebView(this);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                screen.evaluateJavascript("window.back && window.back()", value -> {
                    if (!"true".equals(value)) finish();
                });
            }
        });
        WebSettings ws = screen.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setMediaPlaybackRequiresUserGesture(false);

        ws.setAllowFileAccess(false);
        ws.setAllowContentAccess(false);
        screen.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, android.webkit.WebResourceRequest req) {
                return true;
            }
        });
        screen.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage msg) {
                if (BuildConfig.DEBUG) android.util.Log.d("WahaWeb", msg.messageLevel() + ": " + msg.message() + " (" + msg.sourceId() + ":" + msg.lineNumber() + ")");
                return true;
            }
        });
        screen.addJavascriptInterface(new WahaBridge(), "WahaNative");

        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(true);
            WindowInsetsController wic = getWindow().getInsetsController();
            if (wic != null) {
                wic.setSystemBarsAppearance(
                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                );
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        }
        getWindow().setStatusBarColor(0xFFFFFFFF);
        getWindow().setNavigationBarColor(0xFFFFFFFF);

        FrameLayout container = new FrameLayout(this);
        container.setBackgroundColor(0xFFFFFFFF);
        container.addView(screen, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));

        container.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets sys = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
                v.setPadding(sys.left, sys.top, sys.right, sys.bottom);
                return WindowInsets.CONSUMED;
            }
            v.setPadding(
                insets.getSystemWindowInsetLeft(),
                insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(),
                insets.getSystemWindowInsetBottom()
            );
            return insets.consumeSystemWindowInsets();
        });

        setContentView(container);
        nativeMap=new NativeMap(this,container,screen,this::emit);
        screen.loadUrl("file:///android_asset/index.html");
    }

    private void initFirebaseSafely() {
        try {
            if (FirebaseApp.getApps(this).isEmpty()) {
                FirebaseApp.initializeApp(this);
            }
            if (!FirebaseApp.getApps(this).isEmpty()) {
                AppAttestation.install();
                firebaseAuth = FirebaseAuth.getInstance();
                firebaseReady = true;
            }
        } catch (Throwable ignored) {
            firebaseReady = false;
            firebaseAuth = null;
        }
    }

    private void initNativeTts() {
        nativeTts = new TextToSpeech(this, status -> {
            nativeTtsReady = (status == TextToSpeech.SUCCESS);
            if (nativeTtsReady) {
                nativeTts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String utteranceId) {
                        emitAudioState(utteranceId, "playing", "android_tts");
                    }
                    @Override public void onDone(String utteranceId) {
                        emitAudioState(utteranceId, "ended", "android_tts");
                    }
                    @Override public void onError(String utteranceId) {
                        emitAudioState(utteranceId, "error", "android_tts");
                    }
                });
            }
        });
    }

    private void evalJs(String script) {
        runOnUiThread(() -> {
            if (screen != null) {
                screen.evaluateJavascript(script, null);
            }
        });
    }

    private void emitAuth(boolean ok, String provider, String errorMsg) {
        try {
            JSONObject obj = buildUserJson();
            obj.put("ok", ok);
            obj.put("provider", provider);
            if (errorMsg != null) {
                obj.put("error", errorMsg);
            }
            evalJs("window.onNativeAuth && window.onNativeAuth(" + JSONObject.quote(obj.toString()) + ")");
        } catch (Exception ignored) {
        }
    }

    private JSONObject buildUserJson() {
        JSONObject obj = new JSONObject();
        try {
            obj.put("firebaseReady", firebaseReady);
            if (firebaseReady && firebaseAuth != null && firebaseAuth.getCurrentUser() != null) {
                FirebaseUser u = firebaseAuth.getCurrentUser();
                obj.put("signedIn", true);
                obj.put("uid", u.getUid());
                obj.put("isAnonymous", u.isAnonymous());
                obj.put("email", u.getEmail() != null ? u.getEmail() : "");
                obj.put("displayName", u.getDisplayName() != null ? u.getDisplayName() : "");
            } else {
                obj.put("signedIn", false);
                obj.put("uid", "");
                obj.put("isAnonymous", false);
            }
        } catch (Exception ignored) {
        }
        return obj;
    }

    private void emitAudioState(String requestId, String state, String engine) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("requestId", requestId);
            obj.put("state", state);
            obj.put("engine", engine);
            evalJs("window.onNativeAudioState && window.onNativeAudioState(" + JSONObject.quote(obj.toString()) + ")");
        } catch (Exception ignored) {
        }
    }

    private void startLocationUpdatesInternal() {
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED
                && checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(
                new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION},
                REQ_LOCATION
            );
            return;
        }
        try {
            Location last = null;
            if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                last = locationManager.getLastKnownLocation(LocationManager.GPS_PROVIDER);
            }
            if (last == null && locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                last = locationManager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
            }
            if (last != null) {
                emitLocation(last);
            }
            if (locationListener == null) {
                locationListener = this::emitLocation;
            }
            if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                locationManager.requestLocationUpdates(LocationManager.GPS_PROVIDER, 2500L, 2f, locationListener);
            }
            if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                locationManager.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 4000L, 5f, locationListener);
            }
        } catch (Exception e) {
            evalJs("window.onNativeLocationError && window.onNativeLocationError(" + JSONObject.quote(e.getMessage()) + ")");
        }
    }

    private void emitLocation(Location loc) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("lat", loc.getLatitude());
            obj.put("lon", loc.getLongitude());
            obj.put("accuracy", loc.getAccuracy());
            evalJs("window.onNativeLocation && window.onNativeLocation(" + JSONObject.quote(obj.toString()) + ")");
        } catch (Exception ignored) {
        }
    }

    private void cancelVoiceInternal() {
        voiceRequestId = null;
        if (speechRecognizer != null) {
            speechRecognizer.cancel();
            speechRecognizer.destroy();
            speechRecognizer = null;
        }
    }

    private void emitVoice(String event, String value, String id) {
        if (id == null || !id.equals(voiceRequestId)) return;
        String handler = "window.onNativeVoice" + event;
        evalJs(handler + " && " + handler + "(" + JSONObject.quote(value) + "," + JSONObject.quote(id) + ")");
    }

    private void startVoiceInternal(String langCode, String id) {
        cancelVoiceInternal();
        voiceRequestId = id;
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            pendingVoiceLang = langCode;
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_AUDIO);
            return;
        }
        try {
            if (!SpeechRecognizer.isRecognitionAvailable(this)) {
                emitVoice("Error", "unavailable", id);
                return;
            }
            speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this);
            speechRecognizer.setRecognitionListener(new RecognitionListener() {
                @Override public void onReadyForSpeech(Bundle params) {
                    emitVoice("State", "listening", id);
                }
                @Override public void onBeginningOfSpeech() {}
                @Override public void onRmsChanged(float rmsdB) {}
                @Override public void onBufferReceived(byte[] buffer) {}
                @Override public void onEndOfSpeech() {
                    emitVoice("State", "processing", id);
                }
                @Override public void onError(int error) {
                    emitVoice("Error", "code_" + error, id);
                }
                @Override public void onResults(Bundle results) {
                    ArrayList<String> list = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    String text = (list != null && !list.isEmpty()) ? list.get(0) : "";
                    emitVoice("Result", text, id);
                }
                @Override public void onPartialResults(Bundle partialResults) {}
                @Override public void onEvent(int eventType, Bundle params) {}
            });
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            String localeTag = "ar".equals(langCode) ? "ar-AE" : ("hi".equals(langCode) ? "hi-IN" : "en-US");
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, localeTag);
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false);
            speechRecognizer.startListening(intent);
        } catch (Exception e) {
            emitVoice("Error", "unavailable", id);
        }
    }

    private void stopAudioInternal() {
        runOnUiThread(() -> {
            try {
                if (mediaPlayer != null) {
                    if (mediaPlayer.isPlaying()) mediaPlayer.stop();
                    mediaPlayer.release();
                    mediaPlayer = null;
                }
            } catch (Exception ignored) {
            }
            try {
                if (nativeTts != null && nativeTtsReady) {
                    nativeTts.stop();
                }
            } catch (Exception ignored) {
            }
            if (!activeAudioRequestId.isEmpty()) {
                emitAudioState(activeAudioRequestId, "ended", "stopped");
                activeAudioRequestId = "";
            }
        });
    }

    private void speakViaAndroidTts(String requestId, String text, String langCode) {
        runOnUiThread(() -> {
            if (!requestId.equals(activeAudioRequestId)) return;
            if (!nativeTtsReady || nativeTts == null) {
                emitAudioState(requestId, "error", "android_tts");
                return;
            }
            Locale loc = "ar".equals(langCode) ? new Locale("ar", "AE")
                    : ("hi".equals(langCode) ? new Locale("hi", "IN") : Locale.US);
            nativeTts.setLanguage(loc);
            nativeTts.speak(text, TextToSpeech.QUEUE_FLUSH, null, requestId);
        });
    }

    public class WahaBridge {
        @JavascriptInterface
        public void monitorFarm(String points) {
            SatelliteMonitor.schedule(MainActivity.this, points);
            runOnUiThread(() -> farmSync.monitor(points));
        }

        @JavascriptInterface public void watchFarm(String uid) {
            runOnUiThread(() -> farmSync.watch(uid));
        }

        @JavascriptInterface public void saveFarm(String uid, String payload) {
            runOnUiThread(() -> farmSync.save(uid, payload));
        }

        @JavascriptInterface public boolean mapsEnabled() { return BuildConfig.MAPS_CONFIGURED; }

        @JavascriptInterface public void mapEvent(String id, String action, String payload) {
            runOnUiThread(() -> nativeMap.command(id, action, payload));
        }

        @JavascriptInterface
        public String cachedSatellite(String key) {
            return SatelliteMonitor.read(MainActivity.this, key).toString();
        }

        @JavascriptInterface
        public void refreshSatellite(String key, boolean force) {
            satellitePool.execute(() -> {
                JSONObject result = SatelliteMonitor.refresh(MainActivity.this, key, force);
                runOnUiThread(() -> farmSync.publish(key,result));
                evalJs("window.onSatellite && window.onSatellite(" + JSONObject.quote(key)
                        + "," + JSONObject.quote(result.toString()) + ")");
            });
        }


        @JavascriptInterface
        public String readAsset(String filename) {
            try (InputStream is = getAssets().open(filename)) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int n;
                while ((n = is.read(buf)) != -1) {
                    baos.write(buf, 0, n);
                }
                return baos.toString(StandardCharsets.UTF_8.name());
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public String getAuthState() {
            return buildUserJson().toString();
        }

        @JavascriptInterface
        public void signInAsGuest() {
            emit("onNativeAuth", "{\"ok\":true,\"signedIn\":true,\"isAnonymous\":true,\"provider\":\"guest\",\"uid\":\"guest_local\",\"firebaseReady\":" + firebaseReady + "}");
        }

        @JavascriptInterface
        public void signInWithEmail(String email, String password, boolean isSignUp) {
            if (!firebaseReady || firebaseAuth == null) {
                emitAuth(false, "email", "Firebase is not configured yet. Add app/google-services.json and rebuild, or use Continue as guest.");
                return;
            }
            var task = isSignUp
                    ? firebaseAuth.createUserWithEmailAndPassword(email, password)
                    : firebaseAuth.signInWithEmailAndPassword(email, password);
            task.addOnCompleteListener(MainActivity.this, res -> {
                if (res.isSuccessful()) {
                    emitAuth(true, "email", null);
                } else {
                    String err = res.getException() != null ? res.getException().getMessage() : "Email auth failed";
                    emitAuth(false, "email", err);
                }
            });
        }

        @JavascriptInterface
        public void signInWithGoogle() {
            if (!firebaseReady || firebaseAuth == null) {
                emitAuth(false, "google", "Firebase is not configured yet. Add app/google-services.json and rebuild, or use Continue as guest.");
                return;
            }
            int resId = getResources().getIdentifier("default_web_client_id", "string", getPackageName());
            if (resId == 0) {
                emitAuth(false, "google", "Missing default_web_client_id from google-services.json. Enable Google sign-in in Firebase Console.");
                return;
            }
            String webClientId = getString(resId);
            CredentialManager cm = CredentialManager.create(MainActivity.this);
            GetGoogleIdOption googleIdOption = new GetGoogleIdOption.Builder()
                    .setFilterByAuthorizedAccounts(false)
                    .setServerClientId(webClientId)
                    .build();
            GetCredentialRequest request = new GetCredentialRequest.Builder()
                    .addCredentialOption(googleIdOption)
                    .build();
            cm.getCredentialAsync(
                MainActivity.this,
                request,
                new CancellationSignal(),
                MainActivity.this::runOnUiThread,
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse result) {
                        try {
                            Credential cred = result.getCredential();
                            GoogleIdTokenCredential gid = GoogleIdTokenCredential.createFrom(cred.getData());
                            AuthCredential fbCred = GoogleAuthProvider.getCredential(gid.getIdToken(), null);
                            firebaseAuth.signInWithCredential(fbCred).addOnCompleteListener(MainActivity.this, t -> {
                                if (t.isSuccessful()) emitAuth(true, "google", null);
                                else emitAuth(false, "google", t.getException() != null ? t.getException().getMessage() : "Google sign-in failed");
                            });
                        } catch (Exception e) {
                            emitAuth(false, "google", e.getMessage());
                        }
                    }

                    @Override
                    public void onError(@NonNull GetCredentialException e) {
                        emitAuth(false, "google", e.getMessage());
                    }
                }
            );
        }

        @JavascriptInterface
        public void signOut() {
            runOnUiThread(farmSync::stop);
            SatelliteMonitor.schedule(MainActivity.this, "[]");
            if (firebaseReady && firebaseAuth != null) {
                firebaseAuth.signOut();
            }
            emitAuth(true, "signout", null);
        }

        @JavascriptInterface
        public String getGeminiKeyStatus() {
            return "{\"configured\":" + firebaseReady + "}";
        }

        @JavascriptInterface
        public void askGemini(String requestId, String payloadJson) {
            ioPool.execute(() -> {
                JSONObject response = new JSONObject();
                try {
                    response.put("requestId", requestId);
                    String answer = FarmAI.reply(new JSONObject(payloadJson));
                    response.put("text", answer).put("ok", true);
                } catch (Exception unavailable) {
                    if (BuildConfig.DEBUG) {
                        Throwable cause = unavailable.getCause() == null ? unavailable : unavailable.getCause();
                        android.util.Log.w("WahaAI", "AI request unavailable: " + cause.getClass().getSimpleName());
                    }
                }
                evalJs("window.onNativeGeminiText && window.onNativeGeminiText("
                        + JSONObject.quote(response.toString()) + ")");
            });
        }

        @JavascriptInterface
        public void speakText(String requestId, String text, String langCode) {
            runOnUiThread(() -> {
                stopAudioInternal();
                activeAudioRequestId = requestId;
                emitAudioState(requestId, "loading", "gemini_tts");
            });

            ioPool.execute(() -> {
                try {
                    byte[] audioBytes = FarmAI.speech(text);
                    if (!requestId.equals(activeAudioRequestId)) return;
                    File outWav = new File(getCacheDir(), "waha_tts.wav");
                    try (FileOutputStream fos = new FileOutputStream(outWav)) {
                        fos.write(audioBytes);
                    }
                    runOnUiThread(() -> {
                        try {
                            if (!requestId.equals(activeAudioRequestId)) return;
                            mediaPlayer = new MediaPlayer();
                            mediaPlayer.setDataSource(outWav.getAbsolutePath());
                            mediaPlayer.setOnErrorListener((mp, what, extra) -> {
                                mp.release();
                                if (mp == mediaPlayer) {
                                    mediaPlayer = null;
                                    speakViaAndroidTts(requestId, text, langCode);
                                }
                                return true;
                            });
                            mediaPlayer.setOnPreparedListener(mp -> {
                                if (!requestId.equals(activeAudioRequestId)) return;
                                emitAudioState(requestId, "playing", FarmAI.SPEECH);
                                mp.start();
                            });
                            mediaPlayer.setOnCompletionListener(mp -> {
                                emitAudioState(requestId, "ended", FarmAI.SPEECH);
                                mp.release();
                                mediaPlayer = null;
                            });
                            mediaPlayer.prepareAsync();
                        } catch (Exception e) {
                            speakViaAndroidTts(requestId, text, langCode);
                        }
                    });
                } catch (Exception e) {
                    speakViaAndroidTts(requestId, text, langCode);
                }
            });
        }

        @JavascriptInterface
        public void stopAudio() {
            stopAudioInternal();
        }

        @JavascriptInterface
        public void startVoiceInput(String langCode, String id) {
            runOnUiThread(() -> startVoiceInternal(langCode, id));
        }

        @JavascriptInterface
        public void cancelVoiceInput() {
            runOnUiThread(MainActivity.this::cancelVoiceInternal);
        }

        @JavascriptInterface
        public void requestLocation() {
            runOnUiThread(MainActivity.this::startLocationUpdatesInternal);
        }

        @JavascriptInterface
        public void stopLocation() {
            runOnUiThread(() -> {
                if (locationManager != null && locationListener != null) {
                    try {
                        locationManager.removeUpdates(locationListener);
                    } catch (Exception ignored) {
                    }
                }
            });
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_LOCATION) {
            if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                    || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                startLocationUpdatesInternal();
            } else {
                evalJs("window.onNativeLocationError && window.onNativeLocationError()");
            }
        } else if (requestCode == REQ_AUDIO) {
            if (voiceRequestId == null) return;
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                startVoiceInternal(pendingVoiceLang, voiceRequestId);
            } else {
                emitVoice("Error", "permission", voiceRequestId);
            }
        }
    }

    @Override protected void onStart() { super.onStart(); nativeMap.start(); }
    @Override protected void onResume() { super.onResume(); nativeMap.resume(); }
    @Override protected void onPause() { nativeMap.pause(); super.onPause(); }
    @Override protected void onStop() { nativeMap.stop(); super.onStop(); }
    @Override protected void onDestroy() {
        farmSync.stop();
        nativeMap.destroy();
        stopAudioInternal();
        cancelVoiceInternal();
        if (nativeTts != null) {
            nativeTts.shutdown();
        }
        satellitePool.shutdownNow();
        ioPool.shutdownNow();
        super.onDestroy();
    }

}
