# TrailRelay

TrailRelay is an offline field log for a trail maintenance team. Volunteers record observations and photos while disconnected. A durable device queue syncs with a shared PostgreSQL workspace when connectivity returns. If another volunteer edited the same record, the app keeps both versions visible and lets the volunteer choose.

## Run the local demo

Use Node.js 24 and Docker Compose. Run the API and Expo in separate terminals after starting the database.

```sh
npm ci
docker compose up -d --wait
npm run api
npm start
```

An iOS simulator can use the default API address. For an Android emulator, run Expo with `EXPO_PUBLIC_API_URL=http://10.0.2.2:8056`. For a physical phone, run the API with `API_HOST=0.0.0.0 npm run api` on a trusted private LAN and start Expo with `EXPO_PUBLIC_API_URL=http://YOUR_MAC_LAN_IP:8056 npm start`. The shared API is an unauthenticated local portfolio demo intended for fictional data. Native Android development builds may need a trusted HTTPS endpoint or development-only cleartext traffic enabled.

1. Save a new observation with a photo while the API is unavailable, then reopen the app.
2. Restore connectivity and tap **Sync now**.
3. Load the same record on two clients, edit it on both, and sync. Resolve the second edit using **Keep mine** or **Use shared version**.

On Android and iOS, **Take photo** opens the native camera. **Attach photo** uses the photo library, including when camera access is off.

## Standalone Android demo

Use a disposable ARM64 Android emulator, Java 21, Android SDK platforms 36 and 37, build tools 36.0.0 and 37.0.0, NDK 27.1.12297006, and CMake 3.22.1. Set `ANDROID_HOME` to the SDK. With the demo API running on port 8056:

```sh
npm ci
./scripts/build-android.sh
python3 tests/android_e2e.py --serial emulator-5554 --apk build/trailrelay-android.apk --trials 1
```

Use your emulator's serial from `adb devices`. The build packages the JavaScript bundle in a locally signed APK. Its local demo profile allows HTTP to the emulator and host loopback addresses. The native test uses the emulator's virtual camera and a local fault proxy that drops the first successful upload acknowledgement after PostgreSQL commits it. It checks the pending photo after an offline process restart, then verifies a replay and one stored photo per observation.

On the Android 35 emulator, an observation captured in airplane mode survived a force-stop and offline restart with its JPEG intact. After reconnecting, two upload attempts produced one recorded replay, one server record and one JPEG. The harness verified the result 8.90 seconds after initiating reconnect in this run. [Run evidence](docs/android-evidence.json) · [Photo retained after restart](docs/android-offline.png)

## Consistency

SQLite stores the observation and pending operation together. A PostgreSQL transaction publishes a version and its operation receipt together. Retries with the same operation ID and payload return the original acknowledgement. Divergent edits use an explicit version conflict, and a delayed acknowledgement only updates the matching local operation. The demo uses inline JPEGs with a 2 MiB limit and pulls a small shared collection on each refresh.

## Verify

For a browser demo, run `npx expo export --platform web --output-dir dist`, then `node tests/web-server.mjs` while the API is running. Open [localhost:8057](http://localhost:8057).

`npm test` runs the real API against PostgreSQL and uses persistent SQLite for the offline and acknowledgement-loss scenario. `npx expo export --platform ios` and `npx expo export --platform android` verify the native JavaScript bundles.

Run `npx playwright install chromium` and `npm run test:e2e` after a web export, with ports 8056–8057 free. The browser tests cover an offline photo surviving reload and reaching a second client, plus a two-client edit conflict and its resolution. The iOS JavaScript bundle builds. The device run described here uses an Android emulator.
