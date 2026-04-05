/*
  monitor.js - Safety Engine
  - Loads thresholds.json
  - Processes incoming telemetry for devices
  - Detects overloads, spikes, total load breaches
  - Tracks cumulative energy per device (kWh) and cost
  - Emits alerts via provided alert handler and returns control actions
*/

const fs = require('fs');
const path = require('path');

const THRESHOLDS = JSON.parse(fs.readFileSync(path.join(__dirname, 'thresholds.json')));

class Monitor {
  constructor(alertsEmitter, mqttPublisher) {
    this.alerts = alertsEmitter; // function to call with alert message
    this.publish = mqttPublisher; // function(topic, payload)
    this.devices = {}; // deviceId -> state
    this.globalMax = THRESHOLDS.globalMaxWatts || 5000;
    this.lockdownDeviceCount = THRESHOLDS.lockdownDeviceCount || 2;
    this.rate = THRESHOLDS.electricityRate || 0.18; // $/kWh
  }

  _getThreshold(deviceId) {
    const d = THRESHOLDS.devices[deviceId] || {};
    return {
      safeMax: d.safeMax || 1000,
      critical: d.critical || (d.safeMax ? d.safeMax * 3 : 3000),
      spikeMultiplier: d.spikeMultiplier || 3
    };
  }

  processReading(deviceId, reading) {
    // reading: {power: number, ts: number, status: 'ON'|'OFF'}
    const now = reading.ts || Date.now();
    const power = Number(reading.power) || 0;
    if (!this.devices[deviceId]) {
      this.devices[deviceId] = {
        lastPower: power,
        lastTs: now,
        kwh: 0,
        status: reading.status || 'ON'
      };
    }

    const dev = this.devices[deviceId];
    const deltaMs = Math.max(1, now - dev.lastTs);

    // integrate energy: kWh += power(W) * hours / 1000
    const deltaHours = deltaMs / 3600000;
    const addedKwh = (dev.status === 'ON') ? (power * deltaHours) / 1000 : 0;
    dev.kwh += addedKwh;
    dev.lastKwhUpdate = now;

    // update last readings
    dev.lastPower = power;
    dev.lastTs = now;
    dev.status = reading.status || dev.status || (power > 0 ? 'ON' : 'OFF');

    // Safety checks
    const thr = this._getThreshold(deviceId);
    const alerts = [];

    if (power > thr.critical) {
      alerts.push({ level: 'critical', text: `${deviceId} critical overload (${power} W)` });
      // immediate shutdown for critical
      this._shutdownDevice(deviceId, 'critical overload');
    } else if (power > thr.safeMax) {
      alerts.push({ level: 'warning', text: `${deviceId} overloaded (${power} W > ${thr.safeMax} W)` });
      // may auto-shut if persistent; for now, shut down if > critical or spike
    }

    // Spike detection
    const prev = dev.prevPower || 0;
    if (prev > 0 && power / prev >= thr.spikeMultiplier) {
      alerts.push({ level: 'warning', text: `${deviceId} sudden spike: ${prev} -> ${power} W` });
      // take action: shut off device to protect
      this._shutdownDevice(deviceId, 'sudden spike detected');
    }

    dev.prevPower = power;
    dev.safeMax = thr.safeMax;

    // total home load check
    const totals = this._totalLoad();
    if (totals > this.globalMax) {
      alerts.push({ level: 'critical', text: `Total home load ${totals} W exceeds global max ${this.globalMax} W` });
      // if multiple devices are above critical threshold, lockdown
      const badDevices = Object.keys(this.devices).filter(id => this.devices[id].lastPower > this._getThreshold(id).critical);
      if (badDevices.length >= this.lockdownDeviceCount) {
        this._lockdown('multiple critical devices');
      }
    }

    // Emit alerts
    alerts.forEach(a => this.alerts.emit(a.level, a.text));

    // Return summary for frontend
    return {
      deviceId,
      power,
      status: dev.status,
      kwh: dev.kwh,
      cost: +(dev.kwh * this.rate).toFixed(4),
      totals
    };
  }

  _totalLoad() {
    return Object.values(this.devices).reduce((s, d) => s + (d.lastPower || 0), 0);
  }

  _shutdownDevice(deviceId, reason) {
    this.alerts.emit('critical', `Shutting down ${deviceId}: ${reason}`);
    // publish control message
    try {
      this.publish(`devices/${deviceId}/set`, JSON.stringify({ cmd: 'OFF', reason }));
      // update internal status
      if (this.devices[deviceId]) this.devices[deviceId].status = 'OFF';
    } catch (e) {
      console.error('Publish failed', e);
    }
  }

  _lockdown(reason) {
    this.alerts.emit('critical', `FULL HOME LOCKDOWN: ${reason}`);
    // publish lockdown topic
    try {
      this.publish(`devices/lockdown`, JSON.stringify({ cmd: 'LOCKDOWN', reason }));
      // mark all devices off
      Object.keys(this.devices).forEach(id => this.devices[id].status = 'OFF');
    } catch (e) {
      console.error('Lockdown publish failed', e);
    }
  }

  getDeviceSummary() {
    const out = {};
    for (const [id, s] of Object.entries(this.devices)) {
      out[id] = { lastPower: s.lastPower, status: s.status, kwh: s.kwh, cost: +(s.kwh * this.rate).toFixed(4), safeMax: s.safeMax };
    }
    return out;
  }
}

module.exports = Monitor;
