import { io } from 'socket.io-client';
import fs from 'fs';
import net from 'net';
import { execSync } from 'child_process';
import dotenv from 'dotenv';

dotenv.config();

const { SERVER_URL, AGENT_TOKEN, PRINTER_USB_PATH, PRINTER_NAME, PRINTER_IP, PRINTER_PORT } = process.env;

if (!SERVER_URL || !AGENT_TOKEN) {
  console.error('[agent] Set SERVER_URL and AGENT_TOKEN in .env');
  process.exit(1);
}

const hasPrinter = PRINTER_USB_PATH || PRINTER_NAME || PRINTER_IP;
if (!hasPrinter) {
  console.error('[agent] Set PRINTER_USB_PATH, PRINTER_NAME, or PRINTER_IP in .env');
  process.exit(1);
}

async function printBuffer(buffer, label) {
  if (PRINTER_USB_PATH) {
    return new Promise((resolve, reject) => {
      fs.writeFile(PRINTER_USB_PATH, buffer, (err) => {
        if (err) reject(new Error(`USB write failed: ${err.message}`));
        else resolve();
      });
    });
  }

  if (PRINTER_NAME) {
    const tmpFile = `C:\\Windows\\Temp\\rbprint_${Date.now()}.bin`;
    fs.writeFileSync(tmpFile, buffer);
    try {
      execSync(`cmd /c copy /b "${tmpFile}" "\\\\localhost\\${PRINTER_NAME}"`, { stdio: 'ignore' });
    } finally {
      try {
        fs.unlinkSync(tmpFile);
      } catch {
        /* ignore */
      }
    }
    return;
  }

  if (PRINTER_IP) {
    const port = Number(PRINTER_PORT) || 9100;
    return new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: PRINTER_IP, port }, () => {
        sock.write(buffer, (err) => {
          if (err) {
            sock.destroy();
            reject(err);
            return;
          }
          sock.end();
        });
      });
      const t = setTimeout(() => {
        sock.destroy();
        reject(new Error('Printer timeout'));
      }, 12000);
      sock.on('error', (err) => {
        clearTimeout(t);
        reject(err);
      });
      sock.on('close', () => {
        clearTimeout(t);
        resolve();
      });
    });
  }
}

const url = SERVER_URL.replace(/\/$/, '');
console.log(`[agent] Connecting to ${url}...`);

const socket = io(url, {
  auth: { agentToken: AGENT_TOKEN },
  transports: ['websocket', 'polling'],
  reconnection: true,
  reconnectionDelay: 3000,
  reconnectionDelayMax: 30000,
});

socket.on('connect', () => {
  console.log('[agent] Connected — waiting for print jobs');
});

socket.on('disconnect', (reason) => {
  console.warn(`[agent] Disconnected: ${reason}`);
});

socket.on('connect_error', (err) => {
  console.error(`[agent] Connection error: ${err.message}`);
});

socket.on('print:job', async ({ jobId, payload, label, type }) => {
  const tag = label || type || jobId || 'job';
  console.log(`[agent] Print job: ${tag} (${jobId})`);
  try {
    const buffer = Buffer.from(payload, 'base64');
    await printBuffer(buffer, tag);
    console.log(`[agent] Printed: ${tag}`);
    socket.emit('print:ack', { jobId, status: 'ok' });
  } catch (err) {
    console.error(`[agent] Print failed [${tag}]:`, err.message);
    socket.emit('print:ack', { jobId, status: 'error', error: err.message });
  }
});

process.on('SIGINT', () => {
  socket.disconnect();
  process.exit(0);
});
process.on('SIGTERM', () => {
  socket.disconnect();
  process.exit(0);
});
