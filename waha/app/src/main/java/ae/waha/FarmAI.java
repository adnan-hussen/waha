package ae.waha;

import com.google.firebase.FirebaseApp;
import com.google.firebase.ai.FirebaseAI;
import com.google.firebase.ai.java.GenerativeModelFutures;
import com.google.firebase.ai.type.Content;
import com.google.firebase.ai.type.GenerateContentResponse;
import com.google.firebase.ai.type.GenerationConfig;
import com.google.firebase.ai.type.InlineDataPart;
import com.google.firebase.ai.type.ResponseModality;
import com.google.firebase.ai.type.SpeechConfig;
import com.google.firebase.ai.type.Voice;
import org.json.JSONObject;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Collections;
import java.util.concurrent.TimeUnit;

final class FarmAI {
    static final String SPEECH = "gemini-3.8-flash-tts";
    private static Content content(String message) {
        return new Content.Builder().addText(message).build();
    }

    static String reply(JSONObject payload) throws Exception {
        GenerationConfig config = GenerationConfig.builder().setTemperature(0.35f)
                .setMaxOutputTokens(1024).build();
        var model = FirebaseAI.getInstance(FirebaseApp.getInstance()).generativeModel(
                "gemini-3.5-flash-lite", config, null, null, null, content(payload.getString("system")));
        String text = GenerativeModelFutures.from(model).generateContent(content(payload.getString("prompt")))
                .get(30, TimeUnit.SECONDS).getText();
        if (text == null || text.trim().isEmpty()) throw new IllegalStateException("No reply");
        return text.trim();
    }

    @androidx.annotation.OptIn(markerClass = com.google.firebase.ai.type.PublicPreviewAPI.class)
    static byte[] speech(String text) throws Exception {
        GenerationConfig config = GenerationConfig.builder()
                .setResponseModalities(Collections.singletonList(ResponseModality.AUDIO))
                .setSpeechConfig(new SpeechConfig(new Voice("Kore"))).build();
        var model = FirebaseAI.getInstance(FirebaseApp.getInstance()).generativeModel(SPEECH, config);
        GenerateContentResponse result = GenerativeModelFutures.from(model).generateContent(content(text))
                .get(45, TimeUnit.SECONDS);
        for (InlineDataPart part : result.getInlineDataParts()) {
            if (part.getMimeType().startsWith("audio/")) return wave(part.getInlineData());
        }
        throw new IllegalStateException("No speech");
    }

    static byte[] wave(byte[] data) {
        if (data.length >= 4 && data[0]=='R' && data[1]=='I' && data[2]=='F' && data[3]=='F') return data;
        return ByteBuffer.allocate(44 + data.length).order(ByteOrder.LITTLE_ENDIAN)
                .putInt(0x46464952).putInt(36 + data.length).putInt(0x45564157)
                .putInt(0x20746d66).putInt(16).putShort((short)1).putShort((short)1)
                .putInt(24000).putInt(48000).putShort((short)2).putShort((short)16)
                .putInt(0x61746164).putInt(data.length).put(data).array();
    }
}
