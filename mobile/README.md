# Elites Mobile (Expo / React Native)

Android & iOS mobile client for **Elites**, built with Expo SDK 58, TypeScript, React Navigation native stack, `@shopify/flash-list`, `expo-image`, `expo-video`, `expo-image-picker`, `expo-secure-store`, and `socket.io-client`.

## Features
- **Email + OTP Auth & Configurable Backend URL:** Passwordless email login/signup via 6-digit OTP (`/api/v1/auth/otp/request`, `verify`, `complete-profile`) against the hosted Railway backend (`https://elites-api-production.up.railway.app` by default) or any custom Elites backend (`http://10.0.2.2:4000` Android emulator, LAN IP `http://192.168.x.x:4000`, or custom HTTPS domain via `EXPO_PUBLIC_API_URL` or the in-app **Configure Backend Server URL** panel), stored securely in `expo-secure-store` with automatic `/api/v1/auth/refresh` rotation.
- **Real-Time Group Messaging:** Socket.IO auto-join rooms, live `message:new` / `message:deleted`, ephemeral `typing:start` / `typing:stop`, online presence indicators (`presence:update`), and cursor-paginated message history.
- **Direct-to-S3 Media Sharing:** Requests 60s presigned `PUT` URLs via `POST /api/v1/media/presign`, streams binary media directly via `UploadTask` with upload progress, and renders inline images (`expo-image`) and videos (`expo-video`).
- **Group RBAC Management:** Create groups with member search, add/remove members (`OWNER`/`ADMIN`), promote/demote roles (`OWNER`), and leave groups.

## Building an Installable Android `.apk`

### Option A — GitHub Actions (Recommended, Zero Local Android Setup)
1. Push this repository to GitHub.
2. Open **Actions -> Build Elites Android APK -> Run workflow** (defaults `api_url` to `https://elites-api-production.up.railway.app`; optionally pass a different `api_url`, or override it later inside the app).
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
