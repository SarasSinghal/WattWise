/**
 * Device Factory - generates device scripts dynamically
 */
const fs = require('fs');
const path = require('path');

const DEVICE_TEMPLATES = {
  bulb: {
    base: 9,
    interval: () => 3000 + Math.random() * 2000,
    spike: () => Math.random() < 0.02 ? 50 : 0,
  },
  fan: {
    base: 45,
    interval: () => 3000 + Math.random() * 2000,
    spike: () => Math.random() < 0.03 ? Math.round(Math.random() * 200) : 0,
  },
  AC: {
    base: 1200,
    interval: () => 5000 + Math.random() * 2000,
    spike: () => Math.random() < 0.15 ? Math.round(Math.random() * 800) : 0,
  },
};

function generateDeviceScript(deviceId, deviceType) {
  const template = DEVICE_TEMPLATES[deviceType] || DEVICE_TEMPLATES.bulb;
  
  return `const mqtt = require('mqtt');
const client = mqtt.connect('ws://localhost:3000/mqtt');

const id = '${deviceId}';
const deviceType = '${deviceType}';
let status = 'ON';
let base = ${template.base}; // watts

client.on('connect', () => {
  console.log(\`[\${deviceType}] \${id} connected to broker\`);
  client.subscribe(\`devices/\${id}/set\`);
  client.subscribe('devices/lockdown');
  client.publish(\`devices/\${id}/status\`, JSON.stringify({ status }));
  setInterval(publishTelemetry, ${template.interval()});
});

function publishTelemetry() {
  const spike = (() => {
    ${generateSpikeLogic(deviceType)}
  })();
  const power = status === 'ON' ? base + spike : 0;
  const msg = { power, ts: Date.now(), status };
  client.publish(\`devices/\${id}/telemetry\`, JSON.stringify(msg));
}

client.on('message', (topic, buf) => {
  try {
    const payload = JSON.parse(buf.toString());
    if (topic === \`devices/\${id}/set\`) {
      if (payload.cmd === 'OFF') status = 'OFF';
      if (payload.cmd === 'ON') status = 'ON';
      if (payload.cmd === 'DISCONNECT') {
        client.publish(\`devices/\${id}/status\`, JSON.stringify({ status: 'DISCONNECTED' }));
        setTimeout(() => { 
          try { client.end(true); } catch(e){}
          process.exit(0); 
        }, 200);
      }
      client.publish(\`devices/\${id}/status\`, JSON.stringify({ status, reason: payload.reason || null }));
    } else if (topic === 'devices/lockdown') {
      status = 'OFF';
      client.publish(\`devices/\${id}/status\`, JSON.stringify({ status, lockdown: true }));
    }
  } catch (e) { console.error(\`[\${deviceType}] message parse error\`, e); }
});
`;
}

function generateSpikeLogic(deviceType) {
  if (deviceType === 'bulb') {
    return `return Math.random() < 0.02 ? 50 : 0;`;
  } else if (deviceType === 'fan') {
    return `return Math.random() < 0.03 ? Math.round(Math.random() * 200) : 0;`;
  } else if (deviceType === 'AC') {
    return `return Math.random() < 0.15 ? Math.round(Math.random() * 800) : 0;`;
  }
  return `return 0;`;
}

function createDevice(deviceId, deviceType) {
  const devicesDir = path.join(__dirname, 'devices');
  
  // Ensure devices directory exists
  if (!fs.existsSync(devicesDir)) {
    fs.mkdirSync(devicesDir, { recursive: true });
  }

  const scriptPath = path.join(devicesDir, `${deviceId}.js`);
  
  // Check if device already exists
  if (fs.existsSync(scriptPath)) {
    throw new Error(`Device ${deviceId} already exists`);
  }

  const script = generateDeviceScript(deviceId, deviceType);
  fs.writeFileSync(scriptPath, script);
  
  return scriptPath;
}

function deviceExists(deviceId) {
  const scriptPath = path.join(__dirname, 'devices', `${deviceId}.js`);
  return fs.existsSync(scriptPath);
}

module.exports = {
  createDevice,
  deviceExists,
  DEVICE_TEMPLATES: Object.keys(DEVICE_TEMPLATES),
};
