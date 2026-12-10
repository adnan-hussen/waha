# Waha · واحة

**Soil salinity monitoring and irrigation guidance mobile app for farmers in Al Dhafra, UAE.**

Waha estimates soil salinity across farm plots using an on-device machine learning model and satellite spectral data, without the need for expensive soil salinity laboratory tests or sensors buried in the farm soil. It shows areas in the farmland that need attention, guides farmers to the spot using phone GPS, and provides practical advice in **English, Arabic, and Hindi** using an AI model, via text and voice.

---

## Screenshots

<table>
  <tr>
    <td align="center"><strong>Splash Screen</strong></td>
    <td align="center"><strong>Farm Map &amp; Plain-Language Guidance</strong></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/splash.png" alt="Waha Splash Screen" width="280" /></td>
    <td><img src="docs/screenshots/home.png" alt="Waha Farm Map Home Screen" width="280" /></td>
  </tr>
</table>

---

## Key Features

- **Simple Farmer-First Interface:** Designed in English, Arabic (RTL), and Hindi with direct, everyday farming terms—no technical metrics or jargon.
- **On-Device Salinity Model (`waha/app/src/main/assets/xgb_model.json`):** Runs exported XGBoost models trained on Al Dhafra Sentinel-2 L2A, Copernicus DEM, Landsat 8/9 thermal, Sentinel-1 / ALOS PALSAR-2, ISRIC SoilGrids, and Environment Agency – Abu Dhabi (EAD) open spatial layers (`77.8%` 5-fold polygon-grouped farmland accuracy on the balanced agricultural dataset).
- **Interactive Farm Map & GPS Walking Guide:** Tap any plot to see what was noticed and what to do next, or follow the live GPS compass and distance to walk directly to a flagged plot.
- **Gemini AI Text & Audio Guidance:** Uses **Gemini 4 (`gemini-4-hydrogen`)** for crop- and irrigation-aware advice and **Gemini 3.8 TTS (`gemini-3.8-flash-tts`)** for spoken guidance (with Android `TextToSpeech` fallback and `SpeechRecognizer` voice input).
- **Google Firebase Authentication:** Supports Phone OTP, Google Sign-In (Credential Manager), Email/Password, and **Continue as guest** (Firebase Anonymous Auth).

---

## Project Structure

```text
├── waha/                              # Android application (Java + WebView)
│   └── app/src/main/
│       ├── java/ae/waha/MainActivity.java
│       └── assets/
│           ├── index.html
│           ├── style.css
│           ├── app.js
│           ├── i18n.js
│           ├── palm.js
│           ├── model_engine.js        # On-device XGBoost tree evaluator
│           ├── xgb_model.json         # Exported classifier & regressor trees
│           └── al_dhafra_farms.json   # Al Dhafra farm plot & spatial lookup vectors
├── dataset/                           # Data extraction, enrichment & XGBoost training pipeline
│   ├── build_al_dhafra_dataset.py
│   ├── build_farmland_dataset.py
│   ├── enrich_multisensor_features.py
│   ├── enrich_external_sources.py
│   ├── enrich_palsar_modis_dem.py
│   ├── train_clean_farmland_xgb.py
│   └── export_mobile_model.py
└── docs/screenshots/                  # App screenshots
```

---

## Running the Android App

1. Open `waha/` in Android Studio (or build with JDK 21 and Gradle 8.13).
2. **Optional — Firebase Authentication:** Place your `google-services.json` (package `ae.waha`, with Phone, Google, Email/Password, and Anonymous enabled) in `waha/app/google-services.json`. Until then, **Continue as guest** works out of the box.
3. **Optional — Gemini API Key:** Add `GEMINI_API_KEY=your_key` to `waha/local.properties` or enter it directly inside the app under **Ask Waha → Voice & Smart Advice**.
4. Build and install:
   ```bash
   ./waha/gradlew -p waha assembleDebug
   ```
