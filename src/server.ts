import dotenv from 'dotenv';
import { preloadPersistedConfig } from './platform/setup/application-config.js';

dotenv.config();
preloadPersistedConfig();

const { startServer } = await import('./app/server/start-server.js');

startServer().catch((error) => {
  console.error('❌ Failed to start server:', error);
  process.exit(1);
});
