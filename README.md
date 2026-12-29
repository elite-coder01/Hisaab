# HISAAB Android
Native Android accounting and inventory app foundation.

## Build and release status

Automated APK build workflows and signed APK release workflows have been removed from this repository. Android source code and Gradle project files are retained for development; no APK is built or published automatically.


Pushes to `preview-ui` run GitHub Actions and upload a debug APK artifact. Debug APKs are for testing only and are not eligible for reliable in-place production updates.

## Automatic updates
The app checks the latest GitHub Release when opened and through a 12-hour WorkManager task while enabled. It downloads the APK asset from:
`https://github.com/elite-coder01/Hisaab/releases/latest`
The user must approve Android's package installation prompt. Automatic update is available under **More → Settings → Automatic updates**.

## Required before production releases
Configure a stable Android signing key in GitHub Actions secrets:
- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

Every production APK must use the same signing key and have a higher versionCode. Do not publish an unsigned or debug-signed APK as an update for production installs.
