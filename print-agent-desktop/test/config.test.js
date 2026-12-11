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

  // Jalaram, 2026-09-04. `serverUrl` is joined with paths that already start with '/'
  // in five places. One stored trailing slash made every one of them build
  // "https://host//api/v1/..." — a 404 — and the hub never downloaded the dashboard, so
  // an outage would have left every tablet with no page to load. It was fixed at one
  // call site at a time until it was fixed here, at the only place the value enters.
  test('a stored trailing slash never reaches a caller', () => {
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({
      serverUrl: 'https://app.restrobomb.com/',
      agentToken: 'tok-abc',
    }, null, 2));

    assert.equal(configModule.readConfig().serverUrl, 'https://app.restrobomb.com');
  });

  test('several trailing slashes and stray whitespace go too', () => {
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({
      serverUrl: '  https://app.restrobomb.com///  ',
      agentToken: 'tok-abc',
    }, null, 2));

    assert.equal(configModule.readConfig().serverUrl, 'https://app.restrobomb.com');
  });

  test('writeConfig cleans it on the way in, so the file on disk is clean too', () => {
    // The pairing response and the setup form both hand us whatever the server sent or
    // a human typed. Anything reading config.json directly must not inherit the bug.
    configModule.writeConfig({ serverUrl: 'https://app.restrobomb.com/', agentToken: 't' });

    const onDisk = JSON.parse(fs.readFileSync(path.join(tmpDir, 'config.json'), 'utf-8'));
    assert.equal(onDisk.serverUrl, 'https://app.restrobomb.com');
  });

  test('an empty serverUrl falls back to the default rather than becoming ""', () => {
    // '' would build "/api/v1/..." — a relative URL that fetch rejects outright, which
    // is a worse failure than the doubled slash and just as silent.
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({
      serverUrl: '', agentToken: 'tok-abc',
    }, null, 2));

    assert.ok(configModule.readConfig().serverUrl.startsWith('https://'));
  });
});
