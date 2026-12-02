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

## Consistency

SQLite stores the observation and pending operation together. A PostgreSQL transaction publishes a version and its operation receipt together. Retries with the same operation ID and payload return the original acknowledgement. Divergent edits use an explicit version conflict, and a delayed acknowledgement only updates the matching local operation. The demo uses inline JPEGs with a 2 MiB limit and pulls a small shared collection on each refresh.

## Verify

For a browser demo, run `npx expo export --platform web --output-dir dist`, then `node tests/web-server.mjs` while the API is running. Open [localhost:8057](http://localhost:8057).


`npm test` runs the real API against PostgreSQL and uses persistent SQLite for the offline and acknowledgement-loss scenario. `npx expo export --platform ios` and `npx expo export --platform android` verify the native JavaScript bundles.

Run `npx playwright install chromium` and `npm run test:e2e` after a web export, with ports 8056–8057 free. The browser test verifies an offline photo survives reload and then appears on a second client. The native bundles were built for iOS and Android. Physical-device testing is pending.
