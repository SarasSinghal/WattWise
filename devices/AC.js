const mqtt = require('mqtt');
const client = mqtt.connect('ws://localhost:3000/mqtt');

const id = 'AC';
let status = 'ON';
let base = 1200; // watts typical

client.on('connect', () => {
  console.log('AC connected to broker');
  client.subscribe(`devices/${id}/set`);
  client.subscribe(`devices/lockdown`);
  client.publish(`devices/${id}/status`, JSON.stringify({ status }));
  setInterval(publishTelemetry, 5000 + Math.random()*2000);
});

function publishTelemetry() {
  // compressor cycles, create surges
  const cycle = Math.random() < 0.15 ? Math.round(Math.random()*800) : 0;
  const power = status === 'ON' ? base + cycle : 0;
  const msg = { power, ts: Date.now(), status };
  client.publish(`devices/${id}/telemetry`, JSON.stringify(msg));
}

client.on('message', (topic, buf) => {
  try {
    const payload = JSON.parse(buf.toString());
    if (topic === `devices/${id}/set`) {
        if (payload.cmd === 'OFF') status = 'OFF';
        if (payload.cmd === 'ON') status = 'ON';
        if (payload.cmd === 'DISCONNECT') {
          client.publish(`devices/${id}/status`, JSON.stringify({ status: 'DISCONNECTED' }));
          setTimeout(() => { try { client.end(true); } catch(e){}; process.exit(0); }, 200);
        }
      client.publish(`devices/${id}/status`, JSON.stringify({ status, reason: payload.reason || null }));
    } else if (topic === 'devices/lockdown') {
      status = 'OFF';
      client.publish(`devices/${id}/status`, JSON.stringify({ status, lockdown: true }));
    }
  } catch (e) { console.error('AC msg parse', e); }
});

