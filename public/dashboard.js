// dashboard.js - frontend logic connecting via MQTT and socket.io
const socket = io();

const mqttUrl = `ws://${location.hostname}:${location.port}/mqtt`;
const client = mqtt.connect(mqttUrl);

const devicesEl = document.getElementById('devices');
const messagesEl = document.getElementById('messages');

const deviceCards = {};

function ensureDevice(id) {
  if (deviceCards[id]) return deviceCards[id];
  const el = document.createElement('div'); el.className = 'device';
  el.innerHTML = `<h3>${id}</h3>
    <div>Status: <span class='status' id='status-${id}'>-</span></div>
    <div>Power: <span class='power' id='power-${id}'>0</span> W</div>
    <div class='risk safe' id='risk-${id}'>Safe</div>
    <div>Energy: <span id='kwh-${id}'>0</span> kWh</div>
    <div>Cost: $<span id='cost-${id}'>0</span></div>
    <div class='controls'><button class='btn' id='on-${id}'>ON</button> <button class='btn off' id='off-${id}'>OFF</button> <button class='btn off disconnect' id='disc-${id}'>Disconnect</button></div>`;
  devicesEl.appendChild(el);

  document.getElementById(`on-${id}`).onclick = () => publishControl(id, 'ON');
  document.getElementById(`off-${id}`).onclick = () => publishControl(id, 'OFF');
  document.getElementById(`disc-${id}`).onclick = () => publishControl(id, 'DISCONNECT');

  deviceCards[id] = el;
  return el;
}

function publishControl(id, cmd) {
  client.publish(`devices/${id}/set`, JSON.stringify({ cmd }));
}

client.on('connect', () => {
  console.log('Browser MQTT connected to', mqttUrl);
  // subscribe to telemetry and status
  client.subscribe('devices/+/telemetry');
  client.subscribe('devices/+/status');
});

client.on('message', (topic, buf) => {
  const parts = topic.split('/');
  const id = parts[1];
  const kind = parts[2];
  try {
    const payload = JSON.parse(buf.toString());
    if (kind === 'telemetry') {
      const summary = payload; // note: server sends summarized telemetry via MQTT as well
      updateDevice(id, summary);
    } else if (kind === 'status') {
      appendMessage(`[${id} status] ${buf.toString()}`);
    }
  } catch (e) { console.error('parse', e); }
});

// also listen to socket.io forwarded telemetry (server summary)
socket.on('telemetry', data => {
  updateDevice(data.deviceId, data.payload);
});

socket.on('alert', payload => {
  appendMessage(`[${payload.level}] ${payload.msg}`);
});

socket.on('initial', data => {
  for (const id of Object.keys(data.devices || {})) {
    ensureDevice(id);
    updateDevice(id, data.devices[id]);
  }
});

function updateDevice(id, s) {
  ensureDevice(id);
  const st = document.getElementById(`status-${id}`);
  const powerEl = document.getElementById(`power-${id}`);
  const riskEl = document.getElementById(`risk-${id}`);
  const kwhEl = document.getElementById(`kwh-${id}`);
  const costEl = document.getElementById(`cost-${id}`);

  st.textContent = s.status || 'ON';
  powerEl.textContent = Math.round(s.lastPower || s.power || 0);
  kwhEl.textContent = (s.kwh || 0).toFixed(4);
  costEl.textContent = (s.cost || 0).toFixed(4);

  // risk indicator
  if (s.lastPower > 0 && s.lastPower > 0.9*(s.totals||0)) {
    riskEl.className = 'risk crit'; riskEl.textContent = 'Critical';
  } else if (s.lastPower > (s.safeMax || 100)) {
    riskEl.className = 'risk warn'; riskEl.textContent = 'Warning';
  } else {
    riskEl.className = 'risk safe'; riskEl.textContent = 'Safe';
  }

  // if device disconnected, disable controls
  const onBtn = document.getElementById(`on-${id}`);
  const offBtn = document.getElementById(`off-${id}`);
  const discBtn = document.getElementById(`disc-${id}`);
  if (s.status === 'DISCONNECTED' || s.status === 'OFFLINE') {
    if (onBtn) onBtn.disabled = true;
    if (offBtn) offBtn.disabled = true;
    if (discBtn) discBtn.disabled = true;
    if (st) st.textContent = 'DISCONNECTED';
  } else {
    if (onBtn) onBtn.disabled = false;
    if (offBtn) offBtn.disabled = false;
    if (discBtn) discBtn.disabled = false;
  }
}

function appendMessage(txt) {
  const d = document.createElement('div'); d.className = 'msg'; d.textContent = `[${new Date().toLocaleTimeString()}] ${txt}`;
  messagesEl.prepend(d);
}

// Generate PDF button
const reportPdfBtn = document.getElementById('reportPdfBtn');
if (reportPdfBtn) reportPdfBtn.addEventListener('click', async () => {
  reportPdfBtn.disabled = true; reportPdfBtn.textContent = 'Generating PDF...';
  try {
    const res = await fetch('/report/generate.pdf');
    if (!res.ok) throw new Error('PDF generation failed');
    const blob = await res.blob();
    const a = document.createElement('a'); const obj = URL.createObjectURL(blob);
    a.href = obj; a.download = `wattwise-report.pdf`; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(obj);
    appendMessage('PDF report generated and downloaded.');
  } catch (e) { appendMessage('PDF generation failed: ' + e.message); }
  finally { reportPdfBtn.disabled = false; reportPdfBtn.textContent = 'Generate PDF'; }
});

// Theme toggle
const themeBtn = document.getElementById('themeBtn');
function applyTheme(t) {
  if (t === 'dark') document.body.classList.add('dark'); else document.body.classList.remove('dark');
  localStorage.setItem('wattwise-theme', t);
}
themeBtn.addEventListener('click', () => {
  const cur = localStorage.getItem('wattwise-theme') || 'light';
  const next = cur === 'dark' ? 'light' : 'dark';
  applyTheme(next);
});
// apply saved theme
applyTheme(localStorage.getItem('wattwise-theme') || 'light');

// simple speak helper used by socket 'tts' events
function speak(text) {
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  window.speechSynthesis.speak(u);
}

// Clear messages functionality
document.getElementById('clearMessages').onclick = () => {
  messagesEl.innerHTML = '';
};

// Add new device functionality
document.getElementById('addDeviceBtn').onclick = async () => {
  const deviceId = document.getElementById('newDeviceId').value.trim();
  const deviceType = document.getElementById('deviceType').value;
  
  if (!deviceId) {
    appendMessage('[Error] Please enter a device ID');
    return;
  }
  
  const addBtn = document.getElementById('addDeviceBtn');
  addBtn.disabled = true;
  addBtn.textContent = 'Creating...';
  
  try {
    const res = await fetch('/devices/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId, deviceType })
    });
    
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Failed to create device');
    }
    
    const data = await res.json();
    appendMessage(`[System] Device "${deviceId}" created successfully!`);
    document.getElementById('newDeviceId').value = '';
    ensureDevice(deviceId);
  } catch (e) {
    appendMessage(`[Error] Failed to create device: ${e.message}`);
  } finally {
    addBtn.disabled = false;
    addBtn.textContent = 'Add Device';
  }
};

//hattega
// ---- VOICE ASSISTANT ---- //
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

if (SpeechRecognition) {
  const recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.lang = "en-US";

  recognition.onstart = () => console.log("🎙️ Voice recognition active");
  recognition.onerror = (err) => console.error("Voice error:", err);
  recognition.onresult = (event) => {
    const command = event.results[event.resultIndex][0].transcript.toLowerCase();
    console.log("Heard:", command);
    handleVoiceCommand(command);
  };

  recognition.start();

  function handleVoiceCommand(cmd) {
    if (cmd.includes("lockdown") || cmd.includes("emergency")) {
      fetch("/api/lockdown", { method: "POST" });
      alert("⚠️ Lockdown initiated via voice!");
    } else if (cmd.includes("turn on fan")) {
      fetch("/api/device/fan/on", { method: "POST" });
      alert("🌀 Fan turned on!");
    } else if (cmd.includes("turn off fan")) {
      fetch("/api/device/fan/off", { method: "POST" });
      alert("🌀 Fan turned off!");
    } else if (cmd.includes("turn on bulb")) {
      fetch("/api/device/bulb/on", { method: "POST" });
      alert("💡 Bulb turned on!");
    } else if (cmd.includes("turn off bulb")) {
      fetch("/api/device/bulb/off", { method: "POST" });
      alert("💡 Bulb turned off!");
    }
  }
} else {
  console.error("SpeechRecognition not supported.");
}
