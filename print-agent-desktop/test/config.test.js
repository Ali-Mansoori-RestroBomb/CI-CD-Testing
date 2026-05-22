import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import os from 'os';

describe('config migration', () => {
  let tmpDir;
  let configModule;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-agent-cfg-'));
    process.env.RESTROBOMB_AGENT_DIR_OVERRIDE = tmpDir;
    // bust ESM cache so config.js re-reads the env override
    configModule = await import(`../src/config.js?bust=${Date.now()}`);
  });

  test('migrates legacy { printer: { type: "windows", name: "POS-58" } } into printers.bill', () => {
    const cfgPath = path.join(tmpDir, 'config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({
      serverUrl: 'https://api.example.com',
      agentToken: 'tok-abc',
      printer: { type: 'windows', name: 'POS-58' },
    }, null, 2));

    const cfg = configModule.readConfigWithPrinters();
    assert.ok(cfg.printers, 'printers map present after migration');
    assert.ok(cfg.printers.bill, 'bill printerKey populated');
    assert.equal(cfg.printers.bill.transport, 'usb');
    assert.equal(cfg.printers.bill.name, 'POS-58');
  });

  test('migrates legacy { printer: { type: "lan", ip: "1.2.3.4", port: 9100 } } correctly', () => {
    const cfgPath = path.join(tmpDir, 'config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({
      serverUrl: 'https://api.example.com',
      agentToken: 'tok-abc',
      printer: { type: 'lan', ip: '1.2.3.4', port: 9100 },
    }, null, 2));

    const cfg = configModule.readConfigWithPrinters();
    assert.ok(cfg.printers.bill);
    assert.equal(cfg.printers.bill.transport, 'lan');
    assert.equal(cfg.printers.bill.ip, '1.2.3.4');
    assert.equal(cfg.printers.bill.port, 9100);
  });

  test('preserves existing printers map when present (no double-migration)', () => {
    const cfgPath = path.join(tmpDir, 'config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({
      serverUrl: 'https://api.example.com',
      agentToken: 'tok-abc',
      printer: { type: 'windows', name: 'OLD-58' },
      printers: { kot: { transport: 'bluetooth', deviceId: 'abc' } },
    }, null, 2));

    const cfg = configModule.readConfigWithPrinters();
    assert.equal(cfg.printers.kot.transport, 'bluetooth');
    assert.equal(cfg.printers.bill, undefined, 'no bill entry — printers map already had keys');
  });

  test('no migration when neither config.printer nor config.printers exist', () => {
    const cfgPath = path.join(tmpDir, 'config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({
      serverUrl: 'https://api.example.com',
      agentToken: 'tok-abc',
    }, null, 2));

    const cfg = configModule.readConfigWithPrinters();
    assert.deepEqual(cfg.printers, {});
  });
});
