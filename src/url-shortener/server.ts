/**
 * server.ts: starts the URL shortener HTTP server.
 * Kept separate from app.ts so the app can be tested without binding a port.
 */

import { createApp } from './app';
import { appConfig } from './config/appConfig';

const app = createApp();

app.listen(appConfig.port, () => {
  // eslint-disable-next-line no-console
  console.log(`URL Shortener running on port ${appConfig.port}`);
  // eslint-disable-next-line no-console
  console.log(`Base URL: ${appConfig.baseUrl}`);
});
