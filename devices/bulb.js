const mqtt = require('mqtt');
const client = mqtt.connect('ws://localhost:3000/mqtt');

const id = 'bulb';
let status = 'ON';
let base = 9; // watts

client.on('connect', () => {
  console.log('bulb connected to broker');
  client.subscribe(`devices/${id}/set`);
  client.subscribe(`devices/lockdown`);
  // announce status
  client.publish(`devices/${id}/status`, JSON.stringify({ status }));
  setInterval(publishTelemetry, 3000 + Math.random()*2000);
});

function publishTelemetry() {
  const spike = Math.random() < 0.02 ? 50 : 0; // rare spike
  const power = status === 'ON' ? base + spike : 0;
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
          // announce disconnect and exit
          client.publish(`devices/${id}/status`, JSON.stringify({ status: 'DISCONNECTED' }));
          setTimeout(() => {
            try { client.end(true); } catch (e){}
            process.exit(0);
          }, 200);
        }
      client.publish(`devices/${id}/status`, JSON.stringify({ status, reason: payload.reason || null }));
    } else if (topic === 'devices/lockdown') {
      status = 'OFF';
      client.publish(`devices/${id}/status`, JSON.stringify({ status, lockdown: true }));
    }
  } catch (e) { console.error('bulb msg parse', e); }
});


