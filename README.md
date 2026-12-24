# Home Sport (Android TV)
Needs Node.js 20+ and Android Studio.

    npm install
    npx cap add android
    node tv-setup.js
    npx cap sync
    npx cap open android

In Android Studio: Build > Build APK(s). Then:

    adb connect TV_IP:5555
    adb install android/app/build/outputs/apk/debug/app-debug.apk

After editing files in www/, run `npx cap sync` and rebuild.
