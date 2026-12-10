package ae.waha;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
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
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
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
import com.google.firebase.FirebaseException;
import com.google.firebase.auth.AuthCredential;
import com.google.firebase.auth.EmailAuthProvider;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.GoogleAuthProvider;
import com.google.firebase.auth.PhoneAuthCredential;
import com.google.firebase.auth.PhoneAuthOptions;
import com.google.firebase.auth.PhoneAuthProvider;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

public class MainActivity extends Activity {

    private static final int REQ_LOCATION = 101;
    private static final int REQ_AUDIO = 102;
    private static final String PREFS = "waha_prefs";
    private static final String KEY_GEMINI = "gemini_api_key";

    private WebView screen;
    private final ExecutorService ioPool = Executors.newCachedThreadPool();
    private SharedPreferences prefs;

    private boolean firebaseReady = false;
    private FirebaseAuth firebaseAuth;
    private PhoneAuthProvider.ForceResendingToken phoneResendToken;

    private LocationManager locationManager;
    private LocationListener locationListener;

    private SpeechRecognizer speechRecognizer;
    private String pendingVoiceLang = "en";

    private MediaPlayer mediaPlayer;
    private TextToSpeech nativeTts;
    private boolean nativeTtsReady = false;
    private String activeAudioRequestId = "";

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        locationManager = (LocationManager) getSystemService(LOCATION_SERVICE);

        initFirebaseSafely();
        initNativeTts();

        screen = new WebView(this);
        WebSettings ws = screen.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setMediaPlaybackRequiresUserGesture(false);

        screen.setWebViewClient(new WebViewClient());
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
        getWindow().setStatusBarColor(0xFFF6F6F1);
        getWindow().setNavigationBarColor(0xFFFFFFFF);

        FrameLayout container = new FrameLayout(this);
        container.setBackgroundColor(0xFFF6F6F1);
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
        screen.loadUrl("file:///android_asset/index.html");
    }

    private void initFirebaseSafely() {
        try {
            if (FirebaseApp.getApps(this).isEmpty()) {
                FirebaseApp.initializeApp(this);
            }
            if (!FirebaseApp.getApps(this).isEmpty()) {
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

    private String resolveGeminiKey() {
        String saved = prefs.getString(KEY_GEMINI, "");
        if (saved != null && !saved.trim().isEmpty()) {
            return saved.trim();
        }
        return BuildConfig.GEMINI_API_KEY == null ? "" : BuildConfig.GEMINI_API_KEY.trim();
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
                obj.put("phone", u.getPhoneNumber() != null ? u.getPhoneNumber() : "");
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

    private void startVoiceInternal(String langCode) {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            pendingVoiceLang = langCode;
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_AUDIO);
            return;
        }
        runOnUiThread(() -> {
            try {
                if (!SpeechRecognizer.isRecognitionAvailable(this)) {
                    evalJs("window.onNativeVoiceError && window.onNativeVoiceError('Speech recognition unavailable on this device')");
                    return;
                }
                if (speechRecognizer != null) {
                    speechRecognizer.destroy();
                }
                speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this);
                speechRecognizer.setRecognitionListener(new RecognitionListener() {
                    @Override public void onReadyForSpeech(Bundle params) {
                        evalJs("window.onNativeVoiceState && window.onNativeVoiceState('listening')");
                    }
                    @Override public void onBeginningOfSpeech() {}
                    @Override public void onRmsChanged(float rmsdB) {}
                    @Override public void onBufferReceived(byte[] buffer) {}
                    @Override public void onEndOfSpeech() {
                        evalJs("window.onNativeVoiceState && window.onNativeVoiceState('processing')");
                    }
                    @Override public void onError(int error) {
                        evalJs("window.onNativeVoiceError && window.onNativeVoiceError('code_" + error + "')");
                    }
                    @Override public void onResults(Bundle results) {
                        ArrayList<String> list = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                        String text = (list != null && !list.isEmpty()) ? list.get(0) : "";
                        evalJs("window.onNativeVoiceResult && window.onNativeVoiceResult(" + JSONObject.quote(text) + ")");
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
                evalJs("window.onNativeVoiceError && window.onNativeVoiceError(" + JSONObject.quote(String.valueOf(e.getMessage())) + ")");
            }
        });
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

    private String httpPostJson(String urlStr, String bodyJson) throws Exception {
        URL url = new URL(urlStr);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(45000);
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        try (OutputStream os = conn.getOutputStream()) {
            os.write(bodyJson.getBytes(StandardCharsets.UTF_8));
        }
        int code = conn.getResponseCode();
        InputStream is = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while (is != null && (n = is.read(buf)) != -1) {
            baos.write(buf, 0, n);
        }
        String resp = baos.toString(StandardCharsets.UTF_8.name());
        if (code < 200 || code >= 300) {
            throw new RuntimeException("HTTP " + code + ": " + resp);
        }
        return resp;
    }

    private void speakViaAndroidTts(String requestId, String text, String langCode) {
        runOnUiThread(() -> {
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
            if (!firebaseReady || firebaseAuth == null) {
                try {
                    JSONObject obj = new JSONObject();
                    obj.put("ok", true);
                    obj.put("firebaseReady", false);
                    obj.put("signedIn", true);
                    obj.put("isAnonymous", true);
                    obj.put("uid", "guest_local");
                    obj.put("provider", "guest");
                    evalJs("window.onNativeAuth && window.onNativeAuth(" + JSONObject.quote(obj.toString()) + ")");
                } catch (Exception ignored) {
                }
                return;
            }
            firebaseAuth.signInAnonymously().addOnCompleteListener(MainActivity.this, task -> {
                if (task.isSuccessful()) {
                    emitAuth(true, "guest", null);
                } else {
                    String err = task.getException() != null ? task.getException().getMessage() : "Guest sign-in failed";
                    emitAuth(false, "guest", err);
                }
            });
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
        public void sendPhoneOtp(String phoneNumber) {
            if (!firebaseReady || firebaseAuth == null) {
                emitAuth(false, "phone", "Firebase is not configured yet. Add app/google-services.json and rebuild, or use Continue as guest.");
                return;
            }
            PhoneAuthOptions options = PhoneAuthOptions.newBuilder(firebaseAuth)
                    .setPhoneNumber(phoneNumber)
                    .setTimeout(60L, TimeUnit.SECONDS)
                    .setActivity(MainActivity.this)
                    .setCallbacks(new PhoneAuthProvider.OnVerificationStateChangedCallbacks() {
                        @Override
                        public void onVerificationCompleted(@NonNull PhoneAuthCredential credential) {
                            firebaseAuth.signInWithCredential(credential).addOnCompleteListener(MainActivity.this, t -> {
                                if (t.isSuccessful()) emitAuth(true, "phone", null);
                                else emitAuth(false, "phone", t.getException() != null ? t.getException().getMessage() : "Phone sign-in failed");
                            });
                        }

                        @Override
                        public void onVerificationFailed(@NonNull FirebaseException e) {
                            emitAuth(false, "phone", e.getMessage());
                        }

                        @Override
                        public void onCodeSent(@NonNull String verificationId, @NonNull PhoneAuthProvider.ForceResendingToken token) {
                            phoneResendToken = token;
                            evalJs("window.onNativeOtpSent && window.onNativeOtpSent(" + JSONObject.quote(verificationId) + ")");
                        }
                    })
                    .build();
            PhoneAuthProvider.verifyPhoneNumber(options);
        }

        @JavascriptInterface
        public void verifyPhoneOtp(String verificationId, String code) {
            if (!firebaseReady || firebaseAuth == null) {
                emitAuth(false, "phone", "Firebase not configured");
                return;
            }
            PhoneAuthCredential cred = PhoneAuthProvider.getCredential(verificationId, code);
            firebaseAuth.signInWithCredential(cred).addOnCompleteListener(MainActivity.this, t -> {
                if (t.isSuccessful()) emitAuth(true, "phone", null);
                else emitAuth(false, "phone", t.getException() != null ? t.getException().getMessage() : "Invalid OTP code");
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
                getMainExecutor(),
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
            if (firebaseReady && firebaseAuth != null) {
                firebaseAuth.signOut();
            }
            emitAuth(true, "signout", null);
        }

        @JavascriptInterface
        public String getGeminiKeyStatus() {
            String key = resolveGeminiKey();
            JSONObject obj = new JSONObject();
            try {
                obj.put("configured", !key.isEmpty());
                obj.put("masked", key.length() > 8 ? key.substring(0, 4) + "••••" + key.substring(key.length() - 4) : (key.isEmpty() ? "" : "••••"));
            } catch (Exception ignored) {
            }
            return obj.toString();
        }

        @JavascriptInterface
        public void setGeminiApiKey(String key) {
            prefs.edit().putString(KEY_GEMINI, key == null ? "" : key.trim()).apply();
        }

        @JavascriptInterface
        public void askGemini(String requestId, String payloadJson) {
            ioPool.execute(() -> {
                String apiKey = resolveGeminiKey();
                if (apiKey.isEmpty()) {
                    try {
                        JSONObject res = new JSONObject();
                        res.put("requestId", requestId);
                        res.put("ok", false);
                        res.put("needsKey", true);
                        res.put("error", "Gemini API key not configured");
                        evalJs("window.onNativeGeminiText && window.onNativeGeminiText(" + JSONObject.quote(res.toString()) + ")");
                    } catch (Exception ignored) {}
                    return;
                }
                try {
                    JSONObject reqIn = new JSONObject(payloadJson);
                    String systemText = reqIn.optString("system", "");
                    String userText = reqIn.optString("prompt", "");

                    JSONObject body = new JSONObject();
                    if (!systemText.isEmpty()) {
                        JSONObject sysPart = new JSONObject().put("text", systemText);
                        body.put("systemInstruction", new JSONObject().put("parts", new JSONArray().put(sysPart)));
                    }
                    JSONObject userPart = new JSONObject().put("text", userText);
                    JSONObject content = new JSONObject().put("role", "user").put("parts", new JSONArray().put(userPart));
                    body.put("contents", new JSONArray().put(content));
                    body.put("generationConfig", new JSONObject().put("temperature", 0.35).put("maxOutputTokens", 450));

                    String[] models = new String[]{"gemini-4-hydrogen", "gemini-4-neon", "gemini-2.5-flash"};
                    String rawResp = null;
                    String usedModel = models[0];
                    Exception lastErr = null;
                    for (String model : models) {
                        usedModel = model;
                        try {
                            String endpoint = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent?key=" + apiKey;
                            rawResp = httpPostJson(endpoint, body.toString());
                            break;
                        } catch (Exception ex) {
                            lastErr = ex;
                            String msg = String.valueOf(ex.getMessage());
                            if (!msg.contains("HTTP 404") && !msg.contains("not found")) {
                                break;
                            }
                        }
                    }
                    if (rawResp == null) {
                        throw lastErr != null ? lastErr : new RuntimeException("Gemini request failed");
                    }

                    JSONObject parsed = new JSONObject(rawResp);
                    String replyText = parsed.getJSONArray("candidates")
                            .getJSONObject(0)
                            .getJSONObject("content")
                            .getJSONArray("parts")
                            .getJSONObject(0)
                            .getString("text");

                    JSONObject res = new JSONObject();
                    res.put("requestId", requestId);
                    res.put("ok", true);
                    res.put("model", usedModel);
                    res.put("text", replyText.trim());
                    evalJs("window.onNativeGeminiText && window.onNativeGeminiText(" + JSONObject.quote(res.toString()) + ")");
                } catch (Exception e) {
                    try {
                        JSONObject res = new JSONObject();
                        res.put("requestId", requestId);
                        res.put("ok", false);
                        res.put("error", String.valueOf(e.getMessage()));
                        evalJs("window.onNativeGeminiText && window.onNativeGeminiText(" + JSONObject.quote(res.toString()) + ")");
                    } catch (Exception ignored) {}
                }
            });
        }

        @JavascriptInterface
        public void speakText(String requestId, String text, String langCode) {
            stopAudioInternal();
            activeAudioRequestId = requestId;
            emitAudioState(requestId, "loading", "gemini_tts");

            ioPool.execute(() -> {
                String apiKey = resolveGeminiKey();
                if (apiKey.isEmpty()) {
                    speakViaAndroidTts(requestId, text, langCode);
                    return;
                }
                try {
                    JSONObject body = new JSONObject();
                    JSONObject part = new JSONObject().put("text", text);
                    body.put("contents", new JSONArray().put(new JSONObject().put("parts", new JSONArray().put(part))));
                    JSONObject voice = new JSONObject().put("prebuiltVoiceConfig", new JSONObject().put("voiceName", "Kore"));
                    JSONObject genCfg = new JSONObject()
                            .put("responseModalities", new JSONArray().put("AUDIO"))
                            .put("speechConfig", new JSONObject().put("voiceConfig", voice));
                    body.put("generationConfig", genCfg);

                    String endpoint = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent?key=" + apiKey;
                    String rawResp = httpPostJson(endpoint, body.toString());
                    JSONObject parsed = new JSONObject(rawResp);
                    JSONArray parts = parsed.getJSONArray("candidates").getJSONObject(0).getJSONObject("content").getJSONArray("parts");
                    String b64 = null;
                    for (int i = 0; i < parts.length(); i++) {
                        JSONObject p = parts.getJSONObject(i);
                        if (p.has("inlineData")) {
                            b64 = p.getJSONObject("inlineData").getString("data");
                            break;
                        }
                    }
                    if (b64 == null) {
                        throw new RuntimeException("No audio bytes in Gemini TTS response");
                    }
                    byte[] audioBytes = Base64.decode(b64, Base64.DEFAULT);
                    File outWav = new File(getCacheDir(), "waha_tts.wav");
                    try (FileOutputStream fos = new FileOutputStream(outWav)) {
                        fos.write(audioBytes);
                    }
                    runOnUiThread(() -> {
                        try {
                            mediaPlayer = new MediaPlayer();
                            mediaPlayer.setDataSource(outWav.getAbsolutePath());
                            mediaPlayer.setOnPreparedListener(mp -> {
                                emitAudioState(requestId, "playing", "gemini-3.8-flash-tts");
                                mp.start();
                            });
                            mediaPlayer.setOnCompletionListener(mp -> {
                                emitAudioState(requestId, "ended", "gemini-3.8-flash-tts");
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
        public void startVoiceInput(String langCode) {
            startVoiceInternal(langCode);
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
        if (requestCode == REQ_LOCATION && grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            startLocationUpdatesInternal();
        } else if (requestCode == REQ_AUDIO && grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            startVoiceInternal(pendingVoiceLang);
        }
    }

    @Override
    protected void onDestroy() {
        stopAudioInternal();
        if (speechRecognizer != null) {
            speechRecognizer.destroy();
        }
        if (nativeTts != null) {
            nativeTts.shutdown();
        }
        ioPool.shutdownNow();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        screen.evaluateJavascript("window.back && window.back()", value -> {
            if ("false".equals(value)) {
                finish();
            }
        });
    }
}
