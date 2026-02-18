import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '.env') });

import http from 'http';
import { Server } from 'socket.io';
import connectDB from './src/config/db.js';
import app from './src/app.js';
import { attachOrderSocket } from './src/sockets/order.socket.js';
import { startComplaintEscalationCron, startWhatsAppReviewNudgeCron, startDigestCron, startMoodPresetsCron } from './src/services/cron.service.js';

const PORT = process.env.PORT || 5000;
const ALLOWED_PORTS = [5173, 5174, 5175, 5176, 5177, 5178, 5179, 5180];
const socketOrigins = [
  process.env.CLIENT_URL,
  ...ALLOWED_PORTS.map((p) => `http://localhost:${p}`),
  ...ALLOWED_PORTS.map((p) => `http://127.0.0.1:${p}`),
].filter(Boolean);

const server = http.createServer(app);

const io = new Server(server, {
  cors: { origin: socketOrigins },
});
app.set('io', io);
attachOrderSocket(io);

connectDB().then(() => {
  startComplaintEscalationCron();
  startWhatsAppReviewNudgeCron();
  startDigestCron();
  startMoodPresetsCron();
  server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
});
