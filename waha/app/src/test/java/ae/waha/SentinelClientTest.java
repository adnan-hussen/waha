package ae.waha;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.io.IOException;
import java.time.Instant;

import static org.junit.Assert.*;

public class SentinelClientTest {
    private static final String KEY = "53.80025,23.21892";
    private static final long NOW = Instant.parse("2026-12-12T08:00:00Z").toEpochMilli();

    private JSONObject search(String... days) throws Exception {
        JSONArray features = new JSONArray();
        for (String day : days) {
            features.put(new JSONObject().put("id", "S2C_MSIL2A_202612" + day)
                    .put("properties", new JSONObject()
                            .put("datetime","2026-12-" + day + "T07:03:09.024000Z")
                            .put("s2:processing_baseline","05.13")));
        }
        return new JSONObject().put("features",features);
    }

    private JSONObject pixel(int scl) throws Exception {
        return new JSONObject().put("coordinates", new JSONArray("[53.80025,23.21892]"))
                .put("band_names", new JSONArray("[SCL_b1,B02_b1,B03_b1,B04_b1,B05_b1,B06_b1,B07_b1,B08_b1,B8A_b1,B11_b1,B12_b1]"))
                .put("values",new JSONArray("["+scl+",2004,2588,3055,3621,4313,4741,4923,4923,5126,4733]"));
    }

    @Test public void skipsCloudsAndUsesBandNamesAndProcessingOffset() throws Exception {
        SentinelClient client = new SentinelClient(path -> {
            if (path.startsWith("stac/")) return search("11","06");
            assertTrue(path.contains("point/" + KEY));
            return pixel(path.contains("20261211") ? 9 : 4);
        });
        JSONObject data = client.check(KEY,new JSONObject(),NOW);
        assertEquals("filtered",data.getString("status"));
        JSONObject sample = data.getJSONObject("current");
        assertEquals("S2C_MSIL2A_20261206",sample.getString("scene"));
        assertEquals(.1588,sample.getJSONObject("bands").getDouble("B03"),1e-9);
        assertEquals(.3923,sample.getJSONObject("bands").getDouble("B08"),1e-9);
        assertEquals(Instant.parse("2026-12-06T07:03:09Z").toEpochMilli(),sample.getLong("captured"));
    }

    @Test public void rejectsNoDataAndFutureImages() throws Exception {
        SentinelClient client = new SentinelClient(path -> {
            if (path.startsWith("stac/")) return search("13","11");
            assertFalse(path.contains("20261213"));
            JSONObject point = pixel(5);
            point.getJSONArray("values").put(3,1000);
            return point;
        });
        JSONObject result = client.check(KEY,new JSONObject(),NOW);
        assertFalse(result.has("current"));
        assertEquals("noScene",result.getString("status"));
    }

    @Test public void onlyNewerClearImageReplacesHistory() throws Exception {
        JSONObject saved = new SentinelClient(path -> path.startsWith("stac/") ? search("06") : pixel(4))
                .check(KEY,new JSONObject(),NOW);
        JSONObject same = new SentinelClient(path -> {
            assertTrue(path.startsWith("stac/"));
            return search("06","01");
        }).check(KEY,saved,NOW);
        assertFalse(same.has("previous"));
        JSONObject next = new SentinelClient(path -> path.startsWith("stac/") ? search("11") : pixel(5))
                .check(KEY,same,NOW);
        assertEquals(saved.getJSONObject("current").getString("scene"),next.getJSONObject("previous").getString("scene"));
        assertEquals("S2C_MSIL2A_20261211",next.getJSONObject("current").getString("scene"));
        assertEquals("ready",next.getString("status"));
    }

    @Test public void malformedOrMislocatedResponseCannotOverwriteCache() throws Exception {
        JSONObject saved = new JSONObject().put("checked",NOW-1);
        SentinelClient client = new SentinelClient(path -> path.startsWith("stac/") ? search("11") :
                pixel(5).put("coordinates",new JSONArray("[52.1,23.2]")));
        assertThrows(IOException.class,()->client.check(KEY,saved,NOW));
        assertEquals(NOW-1,saved.getLong("checked"));
        assertFalse(saved.has("current"));
        assertFalse(SentinelClient.validPoint("0.00000,0.00000"));
        assertFalse(SentinelClient.validPoint(KEY + "&assets=other"));
    }
}
