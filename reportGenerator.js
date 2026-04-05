const fs = require('fs');
const path = require('path');
const THRESHOLDS = JSON.parse(fs.readFileSync(path.join(__dirname, 'thresholds.json')));

function ensureReportsDir() {
  const dir = path.join(__dirname, 'reports');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir);
  return dir;
}

function generateRecommendations(devicesSummary, rate) {
  const recs = [];
  const devices = Object.entries(devicesSummary).map(([id, s]) => ({ id, ...s }));
  // 1) Check for any device above critical
  for (const d of devices) {
    const thr = THRESHOLDS.devices[d.id] || {};
    if (d.lastPower && thr.critical && d.lastPower > thr.critical) {
      recs.push(`Check ${d.id} for faults — recent power ${d.lastPower} W exceeded critical threshold (${thr.critical} W).`);
      break;
    }
  }

  // 2) Top consuming device suggestion
  devices.sort((a,b) => (b.kwh||0) - (a.kwh||0));
  if (devices.length > 0) {
    const top = devices[0];
    recs.push(`Reduce runtime or upgrade to an energy-efficient model for ${top.id} (used ${(top.kwh||0).toFixed(3)} kWh, est. $${((top.kwh||0)*rate).toFixed(2)}).`);
  }

  // 3) Load shifting suggestion if a device accounts for large fraction of cost
  const totalCost = devices.reduce((s,d) => s + ((d.kwh||0) * rate), 0);
  const large = devices.filter(d => ((d.kwh||0)*rate) > 0.25 * (totalCost || 1)).map(d => d.id);
  if (large.length) {
    recs.push(`Consider load shifting or scheduled operation for: ${large.join(', ')} to lower peak demand charges.`);
  }

  // Fill with general tips if less than 3
  const general = [
    'Replace incandescent bulbs with LED alternatives to save energy.',
    'Set HVAC temperature a few degrees higher/lower to reduce compressor runtime.',
    'Use smart plugs or schedules to avoid standby power drain.'
  ];
  for (const g of general) {
    if (recs.length >= 3) break;
    if (!recs.includes(g)) recs.push(g);
  }

  return recs.slice(0,3);
}

function generateReport(monitorInstance, opts = {}) {
  const dir = ensureReportsDir();
  const now = new Date();
  const filename = `report-${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}.json`;
  const filepath = path.join(dir, filename);

  const devices = monitorInstance.getDeviceSummary();
  const rate = (THRESHOLDS.electricityRate || 0.18);

  // build per-device details
  const perDevice = {};
  let totalKwh = 0;
  let totalCost = 0;
  for (const [id, s] of Object.entries(devices)) {
    const kwh = +(s.kwh || 0);
    const cost = +(kwh * rate);
    totalKwh += kwh;
    totalCost += cost;
    perDevice[id] = { kwh: +kwh.toFixed(6), cost: +cost.toFixed(4), lastPower: s.lastPower || 0, status: s.status || 'UNKNOWN' };
  }

  const recommendations = generateRecommendations(devices, rate);

  const report = {
    generatedAt: now.toISOString(),
    period: opts.period || `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`,
    profile: opts.profile || null,
    totalKwh: +totalKwh.toFixed(6),
    totalCost: +totalCost.toFixed(4),
    rate,
    devices: perDevice,
    recommendations
  };

  fs.writeFileSync(filepath, JSON.stringify(report, null, 2));
  return { report, filepath };
}

function listReports() {
  const dir = ensureReportsDir();
  return fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort().reverse();
}

function loadReport(name) {
  const dir = ensureReportsDir();
  const p = path.join(dir, name);
  if (!fs.existsSync(p)) throw new Error('Report not found');
  return JSON.parse(fs.readFileSync(p));
}

module.exports = { generateReport, listReports, loadReport };
