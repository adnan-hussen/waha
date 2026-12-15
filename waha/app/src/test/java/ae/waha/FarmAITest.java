package ae.waha;

import org.junit.Test;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;
import static org.junit.Assert.*;

public class FarmAITest {
    @Test public void speechIsPlayableAs24kHzMono() {
        byte[] pcm = {1, 2, 3, 4};
        byte[] wav = FarmAI.wave(pcm);
        ByteBuffer header = ByteBuffer.wrap(wav).order(ByteOrder.LITTLE_ENDIAN);
        assertEquals(40, header.getInt(4));
        assertEquals(1, header.getShort(22));
        assertEquals(24000, header.getInt(24));
        assertEquals(16, header.getShort(34));
        assertEquals(4, header.getInt(40));
        assertArrayEquals(pcm, Arrays.copyOfRange(wav,44,wav.length));
    }
    @Test public void packagedSpeechIsNotWrappedTwice() {
        byte[] wav = FarmAI.wave(new byte[60]);
        assertSame(wav, FarmAI.wave(wav));
    }
}
