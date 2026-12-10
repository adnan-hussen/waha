# Waha project handoff

Updated 10 December 2026. This is context for the next agent. The current brief in `current_idea/idea.md` and the user's newer instructions take precedence over earlier ideas and this summary.

## Project and objective

Waha (واحة) is an Android app for farmers in Al Dhafra, UAE. The brief identifies soil salinity as a cause of reduced crop yields. The intended product uses satellite spectral data and an ML model to estimate soil salinity, then uses an AI language model to explain the result and offer practical guidance in Arabic, English, and Hindi. The audience is local farmers growing different crops, not exclusively date-palm farmers.

The desired main experience is a map of the farmer's farm with regions requiring attention highlighted in red. Tapping a region should explain what is happening and what the farmer can do in simple language. The user also wants an option to guide the farmer to that region using phone location. The user wants guidance based on the satellite estimate, without requiring the farmer to take a soil sample. Suggested actions should account for known farm details such as irrigation type. The user wants the real product's UI, with no visible demo/prototype wording.

Salinity is the intended target. NDVI can indicate vegetation condition but does not directly measure soil salinity, and the user explicitly chose to focus on salinity. A date palm is a visual identity element, not a restriction on the crop or target user.

## Hackathon

The relevant brief is `guidelines/Edition 2 _ Tatweer Hackathon.pdf`. Its environment track includes helping farms use water better or stop soil becoming salty. It asks entrants to choose a specific place, group, and problem, and demonstrate evidence of reduced harm. Submissions are in English. The user explored alternative ideas and explicitly decided to keep Waha.

## Android prototype already built

The project is in `waha/`. It is a Java Android activity hosting local HTML/CSS/JavaScript in a WebView, not a Jetpack Compose app. Key files are:

- `waha/app/src/main/java/ae/waha/MainActivity.java` — Android WebView wrapper.
- `waha/app/src/main/assets/app.js` — screen flow, translations, and placeholder interaction.
- `waha/app/src/main/assets/style.css` — styling and animations.
- `waha/app/src/main/assets/palm.js` — vector palm and plot animation.
- `waha/app/src/main/AndroidManifest.xml` and `waha/app/build.gradle` — Android configuration.

The prototype includes a palm-growing splash screen and three onboarding screens. The first selects English, Arabic, or Hindi. The second shows a growing palm with gently swaying fronds and a Next button. The third has a 2D animation illustrating an alert and practical guidance, then a Get started button. The login screen has a phone number field and Continue as the primary method, plus Google and email options. The visual direction is a clean, flat style with a generous illustration and polished typography. The user shared onboarding and login screenshots as inspiration and explicitly asked that they not be copied literally. The welcome animation should depict a palm tree growing on a plot and gently moving, not a globe. The user requested a smooth animation and successive size increases of 20% and 15%; inspect the current rendering before changing it.

The app then presents farm setup, a stylized farm map with selectable plots, a red alert and explanation, a guidance view, and an assistant view with preset replies. The app stores language and farm name locally. Arabic layout uses right-to-left direction. Exact behavior and layout should be checked in the source and emulator before further work.

**Current limitations:** authentication is simulated, the map and plot salinity are static illustrative data, the route and position are simulated, the assistant replies are scripted, and no satellite pipeline, ML model, LLM, real map, or Android location permission is integrated. User-facing demo labels were removed at the user's request. Do not assume the mock alerts are real estimates.

The last reported verification was a successful `assembleDebug` build and launch on an Android emulator. A sustained frame rate and final visual layout have not been independently verified. Open `waha/` in Android Studio, select JDK 21 for Gradle, sync, select an emulator or connected device, and run the `app` configuration. Gradle 8.13 and Android Gradle Plugin 8.8.2 are configured; Gradle JVM 25 was incompatible in the previous environment.

## Salinity model research

No salinity model has been trained. Random Forest regression and XGBoost were discussed as candidate models to compare, with evaluation on geographically held-out sites. Deep learning was discussed as a possible later approach for image patches or time series. No final model has been selected. Prediction accuracy in Al Dhafra and the ability to distinguish individual farm zones remain unverified. Sentinel-2 bands used for salinity features include bands at 20 m resolution, and canopy cover, dates, spatial resolution, and location uncertainty affect what can be inferred. A 1 km regional estimate alone cannot establish within-farm differences.

Potential datasets: