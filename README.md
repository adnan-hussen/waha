# Waha · واحة

**[Open Waha on the web](https://waha-aldhafra.vercel.app)** · **[Download Waha for Android](https://github.com/adnan-hussen/waha/releases/latest/download/Waha.apk)**

Waha helps farmers in Al Dhafra, UAE, find places where salt may be building up in the soil. Select your farm, check the risk map and get irrigation guidance in English, Arabic or Hindi.

Use the website in your browser, or open **Waha.apk** on a phone running Android 7.0 or later and tap **Install**. You can also find the APK under **Assets** in [GitHub Releases](https://github.com/adnan-hussen/waha/releases).

## Android

| Welcome | Sign in | Select a farm | Soil estimate |
|:---:|:---:|:---:|:---:|
| ![Welcome screen with a 3D date palm](docs/screenshots/welcome.png) | ![Google, email and guest access](docs/screenshots/sign-in.png) | ![Adjustable farm radius and 5 m grid near Liwa](docs/screenshots/select-farm.png) | ![Farm map showing soil salinity risk near Liwa](docs/screenshots/home.png) |

[Launch screen](docs/screenshots/splash.png) · [Language selection](docs/screenshots/language.png) · [Farm settings](docs/screenshots/farm-setup.png)

## Web

| Select a farm | Monitor a plot |
|:---:|:---:|
| ![Desktop farm picker showing a 200-metre radius](docs/screenshots/web-picker.png) | ![Desktop map showing the selected plot, observation date and guidance](docs/screenshots/web-map.png) |

## Changes since Milestone 3

- Replaced five fixed sampling points with a 5 m grid across the selected farm.
- Grouped medium- and high-risk areas under amber and red flags.
- Added a draggable farm boundary, a single-spot view and a scan progress bar.
- Published the Android APK on GitHub Releases.

## How to use Waha

### 1. Set up your farm

Choose a language and tap **Next** through the welcome screens. Choose **Continue as guest** to start right away. Guest settings stay on that device or browser. Sign in with Google or email if you want to sync your farm across devices.

Select your area, enter a farm name, and describe your main crop and how you water it. You can type or tap the microphone. For example, enter “date palms” and “drip irrigation.”

### 2. Select the area to scan

1. Tap **Choose on map**. On the web, you can also search for a farm or town.
2. Tap the map or drag the **Farm center** pin. The entire shaded circle is the area Waha will scan.
3. Drag the handle on the circle’s edge or use the **Farm radius** slider. Check the area in hectares and make sure the circle covers the fields you want to inspect.
4. Tap **Use this circle**, then **Open farm map**. Wait for **Detecting soil salinity** to finish.

To change the circle later, tap **Edit area** on the map. To update your crop or irrigation method, go to **Settings → Edit farm**.

### 3. Read the map

| Map label | What it means | What to do |
| --- | --- | --- |
| 🟢 Healthy | Low estimated risk | Keep an eye on the area during routine checks. |
| 🟠 Watch | Medium estimated risk | Check the soil and nearby irrigation lines for early signs of trouble. |
| 🔴 Attention | High estimated risk | Inspect this area first and consider a soil test to confirm the estimate. |

Tap a flag to see **What we noticed** and **What you can do**. One flag can represent several nearby spots with the same risk level. Tap **Listen** to hear the advice or **Guide me here** to see the direction and distance to the selected location. Allow location access when prompted.

### 4. Check one spot or refresh the farm

Tap anywhere on the map to check a **Single spot**. The pulsing pin marks your selection. Your saved farm stays the same. Tap **Back to farm** to see the whole circle again.

Tap **Refresh** beside **5m resolution** to rescan your farm. Check the image date below the selected location. Waha may show a saved estimate when recent imagery is unavailable.

The 5 m label describes the spacing between estimates. Nearby spots can share the same satellite data. Use the map to decide where to inspect, and confirm salinity with a soil test before making major changes.

### 5. Ask a question

Open **Ask Waha** and type or speak a question such as “What should I check around the drippers in this area?” If the assistant is unavailable, you can still read the guidance on the farm map.

## Map credits

Farm outlines are approximate. Map data comes from [Abu Dhabi Spatial Data Infrastructure](https://arcgis.sdi.abudhabi.ae/agspublish/rest/services/OpenData/ADSDI_OpenData/MapServer/4), [Fields of the World](https://source.coop/ftw/global-data) by Taylor Geospatial and Microsoft AI for Good Research Lab ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), and [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) via [OpenStreetData](https://openstreetdata.org). The [simplified OpenStreetMap extract](waha/app/src/main/assets/dhafra_osm.json) is available under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/).
