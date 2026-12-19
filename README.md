# Waha · واحة

**Soil salinity monitoring and irrigation guidance for farmers, available for Android and web.**

[Open Waha in your browser](https://waha-aldhafra.vercel.app) · [Android setup](#running-the-android-app) · [Web setup](#running-the-web-app)

Waha helps farmers in Al Dhafra, UAE, spot areas where salt may be building up in their farm. It uses satellite spectral data and machine learning to easily measure salt levels in their soil without performing soil lab tests or using expensive sensors. It also turns these detections into actionable guidance using generative AI. Ask Waha for practical guidance in **English, Arabic or Hindi** by text or voice.

Sign in with Google or email to sync your data across many devices. You can also sign in as a Guest without credentials but data will stay stay on the device or browser where you set them up.

## Screenshots

### Android

| Welcome | Sign in | Select a farm | Soil estimate |
|:---:|:---:|:---:|:---:|
| ![Welcome screen with a 3D date palm](docs/screenshots/welcome.png) | ![Google, email and guest access](docs/screenshots/sign-in.png) | ![Adjustable farm radius and 5 m grid in Al Rideem](docs/screenshots/select-farm.png) | ![Liwa plot with a satellite estimate and irrigation advice](docs/screenshots/home.png) |

[Launch screen](docs/screenshots/splash.png) · [Language selection](docs/screenshots/language.png) · [Farm settings](docs/screenshots/farm-setup.png)

### Web

| Select a farm | Monitor a plot |
|:---:|:---:|
| ![Desktop farm picker showing a 200-metre radius](docs/screenshots/web-picker.png) | ![Desktop map showing the selected plot, observation date and guidance](docs/screenshots/web-map.png) |

## Technical Features

- **Languages** — English, Arabic and Hindi.
- **On-Device Salinity Model (`waha/app/src/main/assets/xgb_model.json`):** Runs exported XGBoost models trained on Al Dhafra Sentinel-2 L2A, Copernicus DEM, Landsat 8/9 thermal, Sentinel-1 / ALOS PALSAR-2, ISRIC SoilGrids, and Environment Agency – Abu Dhabi (EAD) open spatial layers (`77.8%` 5-fold polygon-grouped farmland accuracy on the balanced agricultural dataset).
- **Interactive Farm Map & GPS Walking Guide:** Tap any plot to see what was noticed and what to do next, or follow the live GPS compass and distance to walk directly to a flagged plot.
- **AI Text & Audio Guidance:** Uses Firebase AI Logic with **Gemini AI models for crop- and irrigation-aware advice and **Gemini 3.8 TTS for spoken guidance.
- **Google Firebase Authentication:** Supports Google Sign-In and email/password. **Continue as guest** keeps farm settings on the device.

---

**Ask Waha** displays only replies returned by the AI service. If Firebase is unavailable or a request fails, the chat shows an availability notice. On-device soil estimates and the farm map's local advice still work independently.

## Farm details

In [farm setup](docs/screenshots/farm-setup.png) or **Settings → Edit farm**, type your main crop and watering method or tap the microphone beside either field. Android or browser speech recognition transcribes speech in the selected language. When configured, Gemini receives the transcript to extract a short answer. You can edit it before saving. The emulator needs microphone access and audio input from the host to hear live speech.

## Select a farm

Tap **Choose on map** during setup or **Select farm** on the map. With Google Maps enabled, search for a farm or area, for example “Farms in Liwa”. The search button sends the query to [Google Places](https://developers.google.com/maps/documentation/places/android-sdk/text-search) and limits results to the regional search box. Select a result and check its position on the map. A listing may point to an entrance or office. Search coverage and salinity model coverage differ.

Tap the farm center, drag the pin, or use the location button while on the farm. Drag the handle on the circle’s edge or use the slider to adjust the radius from 50 to 1,500 metres in 25-metre steps. The circle approximates the farm area. Regional soil survey polygons do not identify property boundaries.

Saving a circle starts a scan at 5 m intervals in both directions. A 200 m radius gives 5,025 grid points. Waha shades medium-risk cells amber and high-risk cells red. Adjacent cells of the same risk level, including diagonals, share one flag per patch. Zoom in to separate nearby flags or use the list to visit each patch. Tap the map to check a single spot. The labeled pin shows your selection and a dashed circle marks the saved boundary. **Back to farm** restores the area view without changing the saved circle. Tap **Edit area** to move or resize the circle. Waha stores one personal area on this device. You can switch to a regional farm under **Farms** and return to your saved area. Regional plots use the area name and a number.

[View the farm picker](docs/screenshots/select-farm.png)

### Map sources

Google Maps on Android and the web supplies labeled satellite and street views when configured. Map providers receive requests for the visible area. The separate reference layers below help locate fields. They are approximate, and do not establish ownership.

- Administrative lines and names come from Abu Dhabi Spatial Data Infrastructure open data for [districts](https://arcgis.sdi.abudhabi.ae/agspublish/rest/services/OpenData/ADSDI_OpenData/MapServer/4) and [communities](https://arcgis.sdi.abudhabi.ae/agspublish/rest/services/OpenData/ADSDI_OpenData/MapServer/2).
- Dashed gold lines show a filtered subset of 2025 [Fields of the World](https://source.coop/ftw/global-data) first edition predictions from Taylor Geospatial and Microsoft AI for Good Research Lab, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The export limits area to 900–500,000 m², filters confidence below 35 and simplifies exterior rings.
- Solid gold lines show agricultural land use from [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright), via [OpenStreetData](https://openstreetdata.org). The separate [simplified extract](waha/app/src/main/assets/dhafra_osm.json) is available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

## Satellite monitoring

For a personal farm, the open map scans the grid in a worker. It sends the farm location to Earth Search and reads relevant image windows from the public Sentinel-2 cloud-optimized GeoTIFFs on AWS. One scene supplies the optical inputs where clear land pixels are available. The progress bar tracks image retrieval and grid processing. Points without clear imagery use saved estimates. Unsupported points are excluded. The 5 m interval describes sample spacing. Satellite pixels span 10–20 m, baseline data may be much coarser, and adjoining estimates can share the same inputs. Check flagged areas in the field.

The map repeats the area scan hourly while active. Android background monitoring checks the center of a personal farm or the reference plots of a preset farm. Waha checks those coordinates when the map opens and schedules an hourly Android job while connected. Android may defer background runs. Tap **Refresh** to check the selected point immediately. The observation date shows when the image was captured. Open **About this estimate** for the last successful check. New imagery depends on satellite passes, processing and clear pixels.

- The app searches the [Microsoft Planetary Computer Sentinel-2 L2A collection](https://planetarycomputer.microsoft.com/dataset/sentinel-2-l2a) and reads individual pixels through its [point API](https://planetarycomputer.microsoft.com/api/data/v1/docs). This needs internet access and no additional key. The visual map tiles are independent of these observations.
- Each check considers up to 16 recent scenes over 45 days, newest first. Waha accepts vegetation and bare ground with valid reflectance in all ten training bands. It skips cloudy, shadowed, water and missing pixels. A failed check retains the last good estimate. Images over 14 days old are flagged.
- Saved farm points retain the latest two accepted observations on the device. Once a newer one arrives, Waha shows the previous estimate for comparison. If there is no usable cached scene, Waha labels the packaged March 2025 estimate with its date.
- The point service receives the monitored coordinates and the coordinates of any individual points checked by map tap or GPS scan in the supported region. Background checks use the active farm's points. Saving a new area or switching farms replaces the schedule. Signing out cancels it.

### What updates

Both apps run the bundled `xgb_model.json` trained on `al_dhafra_clean_farmland_dataset.csv`. The training dataset and export scripts are maintained separately. Waha replaces six features by name using the new optical observation, then reruns the classifier and regressor. These features are `B03`, `B08`, `SI2`, `SI3`, `BI` and `SI_SWIR`. The other 19 inputs retain their local reference values, including the summer-only `NDSI_SWIR_sum`, thermal and radar inputs. At custom points, those reference values come from nearby survey points.

The training labels represent survey categories. The reported validation scores measure spatial performance on the original data. They do not establish accuracy across seasons or sensitivity to changes in salinity over time. Treat changes as estimates that may also reflect crops, irrigation or seasonal differences. Field measurements at multiple dates are needed to validate trends.

### Verification

Run `./waha/gradlew -p waha testDebugUnitTest lintDebug assembleDebug` and `node --test waha/app/src/test/js/satellite.test.cjs` from the repository root. The optional training replay test uses Python 3 when `dataset/al_dhafra_clean_farmland_dataset.csv` is present. The other tests run without it. Neither test suite requires the satellite service.

## Project Structure

```text
├── waha/                              # Android application (Java + WebView)
│   └── app/src/main/
│       ├── java/ae/waha/MainActivity.java
│       ├── java/ae/waha/FarmAI.java
│       ├── java/ae/waha/FarmSync.java
│       ├── java/ae/waha/NativeMap.java
│       ├── java/ae/waha/SentinelClient.java
│       ├── java/ae/waha/SatelliteMonitor.java
│       └── assets/
│           ├── index.html
│           ├── style.css
│           ├── app.js
│           ├── i18n.js
│           ├── art.js                 # Waha mark, icons and vector scenes
│           ├── diorama.js             # Interactive 3D palm
│           ├── google-map.js          # Native map and Places bridge
│           ├── map-context.js         # Regional labels and field outlines
│           ├── field-map.js           # Leaflet map and walking guide
│           ├── farm-picker.js         # Farm selection and radius controls
│           ├── farm-area.js           # Farm boundary and monitoring points
│           ├── satellite.js            # Observation cache and refresh coordination
│           ├── model_engine.js        # On-device XGBoost tree evaluator
│           ├── xgb_model.json         # Exported classifier & regressor trees
│           └── al_dhafra_farms.json   # Al Dhafra farm plot & spatial lookup vectors
├── web/                               # Browser app and Vercel build
│   ├── build.mjs                      # Packages shared Android assets
│   ├── src/                           # Browser maps, Firebase, GPS, speech and observations
│   └── test/                          # Browser and unit tests
├── firestore.rules                    # Account access rules
└── docs/screenshots/                  # App screenshots
```

---

After changing the grid worker, its dependencies, the prediction engine or grid logic, run `npm run build:grid` in `web` to regenerate the shared Android and web worker bundle.

## Running the web app

[Open Waha on Vercel](https://waha-aldhafra.vercel.app). On desktop and tablet, Waha places navigation at the top and shows plot guidance beside the map. Narrow screens use a single column with bottom navigation. The web and Android apps share translations, animations, field outlines, and the prediction model. Both clients use the same Firebase project and signed-in farm records. Guest settings stay in the current browser profile.

The browser checks for imagery while the page is active and catches up when you return. A closed tab has no background job. Location and microphone access require browser permission. Speech recognition depends on the browser and language. Text entry remains available.

From the repository root, use Node.js 24.12 or newer and run the following commands for a local build.

```sh
cd web
npm ci
npm test
npm run build
python3 -m http.server 8714 --bind 127.0.0.1 --directory .vercel/output/static
```

Open [localhost](http://127.0.0.1:8714) for guest mode with Esri maps. Google Maps, Places, Firebase Authentication, App Check, Firestore and AI Logic run on the configured production hostname. Local builds use `web/browser-config.example.json` by default. For deployment, copy it to the ignored `web/browser-config.json` and fill in the Firebase web configuration, domain, restricted Maps browser key and reCAPTCHA Enterprise site key. Keep private credentials out of that file. A hostname change requires updating the Maps key restrictions, Firebase Authentication authorized domains, reCAPTCHA domain list and browser configuration together.

Google sign-in uses a same-tab redirect. Keep `firebase.authDomain` equal to the web hostname and register `https://waha-aldhafra.vercel.app/__/auth/handler` in the Google OAuth web client's authorized redirect URIs. Register the corresponding callback before moving to another hostname. Vercel proxies `/__/auth/*` to Firebase Hosting so the result iframe and callback share browser storage with Waha. The iframe must allow same-origin framing. See [Firebase redirect guidance](https://firebase.google.com/docs/auth/web/redirect-best-practices).

For production, link the `web` directory with `vercel link --project waha-aldhafra` once, then run `npm run deploy` from that directory. This builds locally from the shared Android assets and uploads the generated Vercel output.

## Running the Android App

Open `waha/` in Android Studio or use JDK 21 with the included Gradle wrapper. From the repository root, run the following with an emulator or device connected.

```bash
./waha/gradlew -p waha installDebug
```

See [Android setup and release](docs/release.md) for Firebase configuration, emulator registration, restricted Maps keys and Play signing. A fresh checkout without service configuration supports local guest setup, Esri maps, satellite checks and on-device predictions. Firebase sign-in, cloud sync and AI require Firebase configuration. Google Maps and Places require a separate Android key for each build type.

## Farm synchronization

Signed-in users can restore their active farm, saved circle, crop and irrigation settings on another device. Waha listens for changes in Cloud Firestore. The last saved settings win. When monitoring starts, Waha compares saved observations for the monitored coordinates with the local cache. Foreground refreshes share newer scenes. Background jobs check imagery on the phone and the app reconciles the results when monitoring next starts.

Guests can explicitly import a local farm during account setup. Chat history stays in memory. Waha sends prompts to Firebase AI Logic for generation. New imagery depends on satellite coverage and cloud conditions.
