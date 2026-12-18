# Cache for Android

Native Kotlin + Jetpack Compose wrapper with Camera/Audio Instant support and a `CacheAndroid` Bluetooth bridge for Discached Mode.

> **iOS:** iOS uses the Cache Web App (PWA) directly from Safari via **Share → Add to Home Screen** — no Xcode build required.

## Build the APK in Android Studio

1. Open the `/android` folder in **Android Studio** (Koala / Ladybug or newer).
2. In `app/build.gradle.kts`, set `CACHE_URL` to your deployed Cache web app URL (default is `http://10.0.2.2:3000` for local emulator testing).
3. Run **Sync Project with Gradle Files**, then click **Build → Build Bundle(s) / APK(s) → Build APK(s)**.

## Native Features Included
- `MainActivity.kt`: Edge-to-edge Compose host, automatic Camera/Microphone grants for one-tap Instants, file uploads for Cimgr & avatars, and back navigation.
- `DiscachedBluetoothBridge.kt`: Exposed on `window.CacheAndroid` for native Bluetooth status checks and bonded peer access on Android 12+.
- `AndroidManifest.xml`: Configured with Camera, Audio, Bluetooth (`SCAN` / `CONNECT` / `ADVERTISE`), and Nearby Wi-Fi permissions.
