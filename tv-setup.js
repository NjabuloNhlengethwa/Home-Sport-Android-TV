// Run once after "npx cap add android"
const fs = require('fs');
const path = 'android/app/src/main/AndroidManifest.xml';
let x = fs.readFileSync(path, 'utf8');
if (!x.includes('LEANBACK_LAUNCHER')) {
  x = x.replace('<application', `<uses-feature android:name="android.software.leanback" android:required="false" />
    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />
    <application android:banner="@drawable/banner"`)
    .replace('android.intent.category.LAUNCHER" />', `android.intent.category.LAUNCHER" />
                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />`);
  fs.writeFileSync(path, x);
}
fs.mkdirSync('android/app/src/main/res/drawable', { recursive: true });
fs.writeFileSync('android/app/src/main/res/drawable/banner.xml',
`<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="320dp" android:height="180dp" android:viewportWidth="320" android:viewportHeight="180">
  <path android:fillColor="#0D2B22" android:pathData="M0,0h320v180h-320z"/>
  <path android:strokeColor="#FFD23F" android:strokeWidth="8" android:pathData="M160,0v180M115,90a45,45 0,1 0,90 0a45,45 0,1 0,-90 0"/>
</vector>`);
console.log('TV settings added');
