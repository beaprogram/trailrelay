import { server, setup } from './server.mjs';
await setup();
const port = Number(process.env.PORT ?? 8056);
const host = process.env.API_HOST ?? '127.0.0.1';
server().listen(port, host, () => console.log(`TrailRelay API listening on http://${host}:${port}`));
