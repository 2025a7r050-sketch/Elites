# Elites Mobile (Expo / React Native)

Android & iOS mobile client for **Elites**, built with Expo SDK 58, TypeScript, React Navigation native stack, `@shopify/flash-list`, `expo-image`, `expo-video`, `expo-image-picker`, `expo-secure-store`, `@react-native-google-signin/google-signin`, and `socket.io-client`.

## Features
- **Google Sign-In & Email + OTP Auth:** Native Android Google Sign-In (`POST /api/v1/auth/google`) via `@react-native-google-signin/google-signin` alongside passwordless email login/signup via 6-digit OTP (`/api/v1/auth/otp/request`, `verify`, `complete-profile`). Targets the hosted Railway backend (`https://elites-api-production.up.railway.app` by default) or any custom Elites backend (`http://10.0.2.2:4000` Android emulator, LAN IP `http://192.168.x.x:4000`, or custom HTTPS domain via `EXPO_PUBLIC_API_URL` or the in-app **Configure Server & Google Auth** panel), stored securely in `expo-secure-store` with automatic `/api/v1/auth/refresh` rotation.
- **Real-Time Group Messaging:** Socket.IO auto-join rooms, live `message:new` / `message:deleted`, ephemeral `typing:start` / `typing:stop`, online presence indicators (`presence:update`), and cursor-paginated message history.
- **Direct-to-S3 Media Sharing:** Requests 60s presigned `PUT` URLs via `POST /api/v1/media/presign`, streams binary media directly via `UploadTask` with upload progress, and renders inline images (`expo-image`) and videos (`expo-video`).
- **Group RBAC Management:** Create groups with member search, add/remove members (`OWNER`/`ADMIN`), promote/demote roles (`OWNER`), and leave groups.

## Google Sign-In Setup (Android)

Native Google Sign-In on Android requires **two** OAuth 2.0 Client IDs inside the same Google Cloud project:

1. **Android OAuth Client ID** (authorizes the Android app via package name + signing certificate SHA-1):
   - Open **Google Cloud Console -> APIs & Services -> Credentials -> Create Credentials -> OAuth client ID**.
   - Application type: **Android**
   - Package name: `com.elites.chat`
   - SHA-1 certificate fingerprint: extract the SHA-1 from the keystore that signs your APK (debug keystore, EAS build keystore, or Google Play App Signing certificate):
     ```bash
     keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android -keypass android
     ```
     *(Tip: when `./gradlew assembleRelease` in CI uses Android's generated debug signing config, check the release APK's signing cert with `keytool -printcert -jarfile app-release.apk` and register that SHA-1 as well.)*
2. **Web Application OAuth Client ID** (required to mint Google ID tokens verified by the Elites backend):
   - In **Credentials -> Create Credentials -> OAuth client ID**, choose **Web application**.
   - Copy its Client ID (e.g. `1234567890-abcdef.apps.googleusercontent.com`).
3. **Configure Mobile & Backend Environment Variables:**
   - **Mobile (build-time):** Set `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` (either via GitHub Actions repository variable `vars.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, the `google_web_client_id` workflow dispatch input, or locally in `.env`). You can also paste or override the Web Client ID in-app under **Configure Server & Google Auth**.
   - **Backend:** Set `GOOGLE_CLIENT_IDS` on your Elites API server (e.g., Railway env vars) to include the same Web Client ID (comma-separated if multiple audiences are needed).

## Building an Installable Android `.apk`

### Option A — GitHub Actions (Recommended, Zero Local Android Setup)
1. Push this repository to GitHub.
2. Open **Actions -> Build Elites Android APK -> Run workflow** (defaults `api_url` to `https://elites-api-production.up.railway.app`; optionally pass `api_url` and `google_web_client_id`, or set repository variables `ELITES_API_URL` and `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, or override them later inside the app).
3. Download the `elites-android-apk` artifact containing `app-release.apk` and install it on Android.

### Option B — Expo EAS Cloud Build
```bash
cd mobile
npx eas-cli@latest login
npx eas-cli@latest build --platform android --profile preview
```
Both `preview` and `production` profiles in `eas.json` output directly installable `.apk` files (`"buildType": "apk"`).

### Option C — Local Development
```bash
cd mobile
npm install
npx tsc --noEmit
npm start
```
