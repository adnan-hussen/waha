# Waha Android setup and release

Waha runs on a local emulator without a Play developer account. The Firebase project `waha-aldhafra-4ef035` uses the Spark plan. The Android package is `ae.waha`. Maps and Places use a separate Google Cloud project. Check that project's billing and quotas independently.

## Local setup

1. Install Android SDK 36, JDK 21 and the Firebase CLI. Run `firebase login` with access to the Waha project. From the repository root, download the app configuration and check your debug certificate.

   ```sh
   firebase apps:sdkconfig ANDROID 1:405251276668:android:e1dcee16cf361bf6ca6ef9 --project waha-aldhafra-4ef035 -o waha/app/google-services.json
   ./waha/gradlew -p waha signingReport
   ```

2. Register a new debug certificate's SHA-1 and SHA-256 under Firebase project settings for `ae.waha`. Refresh the configuration after certificate or Google sign-in changes. Firebase Authentication uses Google and email/password.
3. Use an Android application restriction on the debug Maps key with `ae.waha` and the **debug** SHA-1. Limit API access to Maps SDK for Android and Places API (New). Put `WAHA_MAPS_DEBUG_KEY=…` in the ignored `waha/local.properties`. Google Maps and farm search are enabled only when a key is supplied. See [Google's API security guidance](https://developers.google.com/maps/api-security-best-practices).
4. Run `./waha/gradlew -p waha installDebug`. Open Waha. On each new emulator, follow [Firebase's debug provider guide](https://firebase.google.com/docs/app-check/android/debug-provider) to register its App Check token. Keep this token private. The debug provider is excluded from release builds.
5. Check sign-in, save and restore a farm, search for farms in Liwa and ask Waha a question. Gemini text and preview speech use Firebase AI Logic. Android text-to-speech can read existing text if generated audio fails. Chat shows an availability message if text generation fails.

The build ignores the old `GEMINI_API_KEY`, `GOOGLE_MAPS_API_KEY` and `MAPBOX_ACCESS_TOKEN` settings. Rotate old credentials if builds containing them were distributed. Keep signing material, passwords, debug tokens, local properties and service configuration out of version control.

## Farm data

Cloud Firestore uses the default database in Frankfurt, Germany (`europe-west3`). This region choice applies to Firestore. AI, sign-in, maps and imagery providers process their own requests.

- Signed-in users save settings and the optional personal circle under `users/{uid}/farms/current`. Observations live at `users/{uid}/observations/{longitude,latitude}` and can include the last two accepted scenes per point. Previously monitored points can persist after the selected farm changes.
- Guest settings stay local. Using maps, imagery, speech recognition or AI can still send data to those services. Signing out stops scheduled checks and keeps cached data on the device.
- Firestore uses App Check and [owner-only rules](../firestore.rules). A rules update can be deployed from the repository root with `firebase deploy --only firestore:rules --project waha-aldhafra-4ef035` after testing.

## Before Play testing

1. Create the Waha app in [Google Play Console](https://play.google.com/console). In Android Studio choose **Build → Generate Signed Bundle / APK → Android App Bundle**. Select your upload keystore or choose **Create new**. Keep an encrypted backup of the keystore and credentials. Follow [Android's signing guide](https://developer.android.com/studio/publish/app-signing).
2. Prepare an internal testing release. If Play needs a first bundle to configure signing, upload the signed bundle and keep the release in draft. Confirm the package and signing choice. Android Studio's upload key signs the upload. Google Play uses its app signing key to sign installed copies.
3. In **Protected with Play → Play Store protection → Manage Play app signing**, copy the public SHA-1 and SHA-256 values for each **app signing** certificate. See [Play App Signing](https://support.google.com/googleplay/android-developer/answer/9842756?hl=en).
4. Add these fingerprints to Firebase and refresh `google-services.json`. Link Play Integrity to the Waha Firebase project and verify the release SHA-256 registration in [App Check](https://firebase.google.com/docs/app-check/android/play-integrity-provider).
5. Create a separate restricted Android key for Maps SDK for Android and Places API (New), using `ae.waha` with the Play SHA-1 values. Set `WAHA_MAPS_RELEASE_KEY` in local properties or the build environment. The release build defaults to Esri and omits Places search without this key.
6. Increase `versionCode` if a bundle has already been uploaded. Build and sign the updated bundle. Install through Play internal testing and verify App Check, authentication, map search, farm restore, AI and satellite refresh. The Gradle `bundleRelease` output alone is unsigned in this checkout.
7. Before public distribution, review service quotas, privacy disclosures, data retention, account and data deletion, Data safety, and the production testing requirements shown for your Play account.

## Verification

Run from the repository root with JDK 21 on the path.

```sh
./waha/gradlew -p waha assembleDebug testDebugUnitTest lintDebug bundleRelease
node --test waha/app/src/test/js/satellite.test.cjs
firebase emulators:exec --project demo-waha --only firestore 'node --test waha/app/src/test/firestore/access.cjs'
```
