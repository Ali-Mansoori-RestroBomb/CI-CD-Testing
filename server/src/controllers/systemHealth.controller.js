import mongoose from 'mongoose';
import os from 'os';
import { brain } from '../services/brainClient.js';

/**
 * GET /api/v1/superadmin/system-health
 * Aggregates health data from all services for the superadmin monitoring panel.
 */
export async function getSystemHealth(req, res, next) {
  try {
    const results = await Promise.allSettled([
      checkBrain(),
      checkMongoDB(),
      checkRedis(),
      checkClaudeBudget(),
      checkBrainBudget(),
      countPrintAgents(req),
      getSystemInfo(),
      getCronStatus(),
    ]);

    const [
      brainHealth,
      mongoHealth,
      redisHealth,
      claudeBudget,
      brainBudget,
      printAgents,
      systemInfo,
      cronStatus,
    ] = results.map((r) => (r.status === 'fulfilled' ? r.value : { status: 'error', error: r.reason?.message }));

    res.json({
      timestamp: new Date().toISOString(),
      brain: brainHealth,
      mongodb: mongoHealth,
      redis: redisHealth,
      claudeBudget,
      brainBudget,
      printAgents,
      system: systemInfo,
      crons: cronStatus,
    });
  } catch (err) {
    next(err);
  }
}

async function checkBrain() {
  try {
    const data = await brain.health();
    if (!data) return { status: 'down', message: 'Brain unreachable' };
    return {
      status: 'up',
      ...data,
    };
  } catch (err) {
    return { status: 'down', message: err.message };
  }
}

function checkMongoDB() {
  const stateMap = { 0: 'disconnected', 1: 'connected', 2: 'connecting', 3: 'disconnecting' };
  const state = mongoose.connection.readyState;
  const dbName = mongoose.connection.db?.databaseName || mongoose.connection.name || 'unknown';
  return {
    status: state === 1 ? 'up' : 'down',
    state: stateMap[state] || 'unknown',
    database: dbName,
    host: mongoose.connection.host || 'unknown',
  };
}

async function checkRedis() {
  const { createClient } = await import('redis');
  const client = createClient({ url: process.env.REDIS_URL || 'redis://localhost:6379' });
  client.on('error', () => {});
  try {
    await client.connect();
    const pong = await client.ping();
    const info = await client.info('memory');
    const usedMemMatch = info.match(/used_memory_human:([^\r\n]+)/);
    return {
      status: 'up',
      ping: pong,
      usedMemory: usedMemMatch ? usedMemMatch[1] : 'unknown',
    };
  } catch (err) {
    return { status: 'down', message: err.message };
  } finally {
    try { await client.quit(); } catch (_) {}
  }
}

function checkClaudeBudget() {
  return {
    globalMaxCalls: process.env.CLAUDE_DAILY_MAX_CALLS || 'unlimited',
    apiKeyConfigured: !!process.env.CLAUDE_API_KEY,
  };
}

async function checkBrainBudget() {
  return {
    limits: {
      starter: { brain: 30, llm: 10 },
      growth: { brain: 200, llm: 80 },
      pro: { brain: 1000, llm: 400 },
      enterprise: { brain: 5000, llm: 2000 },
    },
  };
}

function countPrintAgents(req) {
  const io = req.app.get('io');
  if (!io) return { connected: 0 };
  let count = 0;
  const agents = [];
  for (const [, socket] of io.sockets.sockets) {
    if (socket.data.role === 'print_agent') {
      count++;
      agents.push({
        restaurantId: socket.data.restaurantId,
        connectedAt: socket.handshake.time,
      });
    }
  }
  return { connected: count, agents };
}

function getSystemInfo() {
  const uptimeSeconds = process.uptime();
  const hours = Math.floor(uptimeSeconds / 3600);
  const mins = Math.floor((uptimeSeconds % 3600) / 60);
  return {
    nodeVersion: process.version,
    platform: os.platform(),
    arch: os.arch(),
    uptime: `${hours}h ${mins}m`,
    uptimeSeconds: Math.round(uptimeSeconds),
    memoryUsage: {
      rss: formatBytes(process.memoryUsage().rss),
      heapUsed: formatBytes(process.memoryUsage().heapUsed),
      heapTotal: formatBytes(process.memoryUsage().heapTotal),
    },
    cpuCount: os.cpus().length,
    loadAvg: os.loadavg().map((l) => l.toFixed(2)),
    totalMemory: formatBytes(os.totalmem()),
    freeMemory: formatBytes(os.freemem()),
  };
}

function getCronStatus() {
  return {
    jobs: [
      { name: 'Complaint Escalation', schedule: '*/15 * * * *', description: 'Escalate open complaints after 48h' },
      { name: 'WhatsApp Review Nudge', schedule: '*/15 * * * *', description: 'Send review link 30min after served' },
      { name: 'Daily Pulse Generate', schedule: '0 6 * * * (IST)', description: 'Generate yesterday pulse for all restaurants' },
      { name: 'Daily Pulse WhatsApp', schedule: '0 7 * * * (IST)', description: 'Send pulse summary to owners' },
      { name: 'Mood Presets Refresh', schedule: '0 4 * * * (IST)', description: 'Regenerate mood presets for active restaurants' },
      { name: 'Co-occurrence Map', schedule: '0 2 * * * (IST)', description: 'Build upsell pairing data' },
      { name: 'Frequent Items', schedule: '0:30 0 * * * (IST)', description: 'Update popular items for each restaurant' },
      { name: 'Stock Reset', schedule: '0 0 * * * (IST)', description: 'Reset daily stock counts at midnight' },
      { name: 'Wave Auto-fire', schedule: 'every 30s', description: 'Advance done_cooking waves past buffer time' },
      { name: 'Delay Notification', schedule: '*/5 * * * *', description: 'Push notify for overdue orders' },
      { name: 'Payment Timeout', schedule: '*/10 * * * *', description: 'Cancel payment_pending orders after 30min' },
      { name: 'Table Session Idle', schedule: '*/2 * * * *', description: 'Close empty idle table sessions' },
      { name: 'Dead Hour Offer', schedule: ':05 * * * * (IST)', description: 'Detect dead hours and create offers' },
      { name: 'Churn Scan', schedule: '0 2 * * * (IST)', description: 'Refresh customer churn scores' },
      { name: 'Prep Prediction Generate', schedule: '0 5 * * * (IST)', description: 'Generate today prep predictions' },
      { name: 'Prep WhatsApp', schedule: '0 8 * * * (IST)', description: 'Send prep summary to Growth+ owners' },
      { name: 'Peak Hour Prep Alert', schedule: ':10 * * * *', description: 'WhatsApp owner before predicted peak' },
      { name: 'Health Score', schedule: '2 AM IST', description: 'Compute health scores for all restaurants' },
      { name: 'Alert Cron', schedule: '6 AM IST', description: 'Generate superadmin alerts' },
      { name: 'Overdue Detection', schedule: '3 AM IST', description: 'Detect overdue payments' },
      { name: 'MRR Snapshot', schedule: '1st of month, 1 AM IST', description: 'Monthly recurring revenue snapshot' },
      { name: 'Stock Reminder', schedule: '10:30 PM IST', description: 'WhatsApp reminder for pending stock log' },
      { name: 'Inventory Alert Scan', schedule: '8 AM IST', description: 'Scan all restaurants for inventory alerts' },
      { name: 'Session Cleanup', schedule: 'Sunday 3 AM IST', description: 'Delete old revoked/expired sessions' },
    ],
  };
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  const kb = bytes / 1024;
  if (kb < 1024) return kb.toFixed(1) + ' KB';
  const mb = kb / 1024;
  if (mb < 1024) return mb.toFixed(1) + ' MB';
  return (mb / 1024).toFixed(2) + ' GB';
}
