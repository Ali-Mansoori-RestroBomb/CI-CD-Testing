import net from 'net';
import os from 'os';

/**
 * Print to a LAN printer by IP address.
 * Connects to port 9100 (standard raw ESC/POS) and sends the buffer.
 * @param {string} ip - IP address of the LAN printer
 * @param {number} port - Port number (default 9100)
 * @param {Buffer} escposBytes - Raw ESC/POS bytes to print
 */
export function printToLan(ip, port, escposBytes) {
  const portNum = Number(port) || 9100;
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: ip, port: portNum }, () => {
      sock.write(escposBytes, (err) => {
        if (err) {
          sock.destroy();
          reject(err);
          return;
        }
        sock.end();
      });
    });
    const timeout = setTimeout(() => {
      sock.destroy();
      reject(new Error('LAN printer connection timeout'));
    }, 12000);
    sock.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
    sock.on('close', () => {
      clearTimeout(timeout);
      resolve();
    });
  });
}

/**
 * Scan local /24 subnets for open port 9100 (raw ESC/POS printers).
 * Returns [{ name, type: 'lan', address, port: 9100 }]
 */
export async function scanLanPrinters() {
  const ifaces = os.networkInterfaces();
  const subnets = [];
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal && iface.netmask === '255.255.255.0') {
        const parts = iface.address.split('.');
        subnets.push(parts[0] + '.' + parts[1] + '.' + parts[2]);
      }
    }
  }

  const found = [];
  const TIMEOUT = 300;

  function probe(ip) {
    return new Promise((resolve) => {
      const sock = net.createConnection({ host: ip, port: 9100, timeout: TIMEOUT }, () => {
        sock.destroy();
        resolve(ip);
      });
      sock.on('error', () => resolve(null));
      sock.on('timeout', () => {
        sock.destroy();
        resolve(null);
      });
    });
  }

  for (const subnet of subnets) {
    for (let batch = 1; batch <= 254; batch += 30) {
      const promises = [];
      for (let i = batch; i < Math.min(batch + 30, 255); i++) {
        promises.push(probe(subnet + '.' + i));
      }
      const results = await Promise.all(promises);
      for (const ip of results) {
        if (ip) {
          found.push({
            name: 'LAN Printer (' + ip + ')',
            type: 'lan',
            address: ip,
            port: 9100,
          });
        }
      }
    }
  }

  return found;
}
