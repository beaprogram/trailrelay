import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.mjs',
  timeout: 45000,
  use: { baseURL: 'http://127.0.0.1:8057', viewport: {width: 390, height: 844} },
  webServer: [
    { command: 'npm run api', url: 'http://127.0.0.1:8056/health', timeout: 20000 },
    { command: 'node tests/web-server.mjs', url: 'http://127.0.0.1:8057', timeout: 20000 },
  ],
});
