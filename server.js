
const path = require('path');
const fs = require('fs');
const express = require('express');
const http = require('http');
const websocketStream = require('websocket-stream');
const aedes = require('aedes')();
const mqtt = require('mqtt');
const { Server } = require('socket.io');
const { spawn } = require('child_process');

const Alerts = require('./alerts');
const Monitor = require('./monitor');
const reportGen = require('./reportGenerator');
const deviceFactory = require('./deviceFactory');
const PDFDocument = require('pdfkit');

const PORT = process.env.PORT || 3000;
const MQTT_WS_PATH = '/mqtt';

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Serve dashboard at root for convenience
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});

const httpServer = http.createServer(app);

// Attach websocket-stream to Aedes on the same http server at /mqtt
httpServer.on('request', (req, res) => {
  // express handles static; other paths default
});

httpServer.on('upgrade', (req, socket, head) => {
  // allow ws upgrade on /mqtt
});

// Listen and then attach websocketstream
httpServer.listen(PORT, () => {
  console.log(`WattWise server running on http://localhost:${PORT}`);
});

// Attach websocket stream to the running server
websocketStream.createServer({ server: httpServer, path: MQTT_WS_PATH }, stream => {
  aedes.handle(stream);
});

// Also run plain TCP MQTT (optional) on 1883 if permission
try {
  const net = require('net');
  const mqttPort = 1883;
  net.createServer(aedes.handle).listen(mqttPort, () => console.log(`Aedes MQTT TCP listening on ${mqttPort}`));
} catch (e) {
  console.warn('Could not start TCP MQTT on 1883 (maybe permissions). Using only ws.');
}

// Setup socket.io for dashboard interactions
const io = new Server(httpServer, { path: '/socket.io' });

// Track running device processes
const runningDevices = new Map();

// Alerts manager
const alerts = new Alerts(io);

// A simple MQTT client that connects over websocket to our broker to subscribe & publish
const mqttUrl = `ws://localhost:${PORT}${MQTT_WS_PATH}`;
const mqttClient = mqtt.connect(mqttUrl);

mqttClient.on('connect', () => {
  console.log('Backend MQTT client connected to broker via', mqttUrl);
  // Subscribe to telemetry from devices
  mqttClient.subscribe('devices/+/telemetry', err => { if (err) console.error(err); });
  // Subscribe to device status announcements
  mqttClient.subscribe('devices/+/status');
});

function mqttPublish(topic, payload) {
  mqttClient.publish(topic, payload);
}

// Safety monitor
const monitor = new Monitor(alerts, mqttPublish);

mqttClient.on('message', (topic, buf) => {
  try {
    const msg = buf.toString();
    const parts = topic.split('/');
    // topics: devices/<id>/telemetry or devices/<id>/status
    if (parts[0] === 'devices') {
      const id = parts[1];
      const kind = parts[2];
      if (kind === 'telemetry') {
        const payload = JSON.parse(msg);
        const summary = monitor.processReading(id, payload);
        // forward telemetry and summary via socket.io
        io.emit('telemetry', { deviceId: id, payload: summary });
      } else if (kind === 'status') {
        const statusPayload = JSON.parse(msg);
        io.emit('status', { deviceId: id, msg });

        // Handle device disconnection
        if (statusPayload.status === 'DISCONNECTED') {
          // Remove from running devices when disconnected
          if (runningDevices.has(id)) {
            const deviceProcess = runningDevices.get(id);
            deviceProcess.kill('SIGTERM');
            runningDevices.delete(id);
            console.log(`Device ${id} disconnected and process terminated`);
          }
        }
      }
    }
  } catch (e) {
    console.error('Failed to process MQTT message', e);
  }
});

// Handle socket.io connections
io.on('connection', socket => {
  console.log('dashboard connected');
  // send current device summary
  socket.emit('initial', { devices: monitor.getDeviceSummary() });

  socket.on('control', ({ deviceId, cmd }) => {
    // publish control
    mqttClient.publish(`devices/${deviceId}/set`, JSON.stringify({ cmd }));
  });
});

// Reports endpoints
app.get('/report/generate', (req, res) => {
  try {
    const profile = req.query.profile || null;
    const { report, filepath } = reportGen.generateReport(monitor, { period: req.query.period, profile });
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(filepath)}"`);
    return res.send(JSON.stringify(report, null, 2));
  } catch (e) {
    console.error('Report generation failed', e);
    res.status(500).json({ error: e.message });
  }
});

// Generate PDF version of the report
app.get('/report/generate.pdf', (req, res) => {
  try {
    const profile = req.query.profile || null;
    const { report, filepath } = reportGen.generateReport(monitor, { period: req.query.period, profile });
    const pdfName = path.basename(filepath).replace(/\.json$/, '.pdf');
    const pdfPath = path.join(path.dirname(filepath), pdfName);

    // create PDF
    const doc = new PDFDocument();
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${pdfName}"`);

    // stream to file and response
    const fileStream = fs.createWriteStream(pdfPath);
    doc.pipe(fileStream);
    doc.pipe(res);

    doc.fontSize(20).text('WattWise Monthly Report', { align: 'center' });
    doc.moveDown();
    if (report.profile) doc.fontSize(12).text(`Profile: ${report.profile}`);
    doc.fontSize(10).text(`Generated: ${report.generatedAt}`);
    doc.moveDown();
    doc.fontSize(12).text(`Total Energy: ${report.totalKwh} kWh`);
    doc.text(`Total Cost: $${report.totalCost}`);
    doc.moveDown();
    doc.fontSize(14).text('Per-device breakdown');
    for (const [id, d] of Object.entries(report.devices)) {
      doc.fontSize(10).text(`- ${id}: ${d.kwh} kWh, $${d.cost}, lastPower ${d.lastPower} W, status ${d.status}`);
    }
    doc.moveDown();
    doc.fontSize(14).text('Recommendations');
    report.recommendations.forEach((r, i) => doc.fontSize(10).text(`${i+1}. ${r}`));

    doc.end();
  } catch (e) {
    console.error('PDF generation failed', e);
    res.status(500).json({ error: e.message });
  }
});

app.get('/reports', (req, res) => {
  try {
    const list = reportGen.listReports();
    res.json({ reports: list });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/report/:name', (req, res) => {
  try {
    const r = reportGen.loadReport(req.params.name);
    res.json(r);
  } catch (e) { res.status(404).json({ error: e.message }); }
});

// Device Management API
app.post('/devices/create', (req, res) => {
  try {
    const { deviceId, deviceType } = req.body;
    if (!deviceId || !deviceType) {
      return res.status(400).json({ error: 'deviceId and deviceType are required' });
    }
    if (!deviceFactory.DEVICE_TEMPLATES.includes(deviceType)) {
      return res.status(400).json({ error: `Invalid device type. Supported: ${deviceFactory.DEVICE_TEMPLATES.join(', ')}` });
    }
    if (deviceFactory.deviceExists(deviceId)) {
      return res.status(409).json({ error: `Device ${deviceId} already exists` });
    }

    const scriptPath = deviceFactory.createDevice(deviceId, deviceType);

    // Automatically start the device process
    try {
      const deviceProcess = spawn('node', [scriptPath], {
        stdio: ['pipe', 'pipe', 'pipe'],
        cwd: path.dirname(scriptPath)
      });

      // Store the process reference
      runningDevices.set(deviceId, deviceProcess);

      // Handle process events
      deviceProcess.on('exit', (code) => {
        console.log(`Device ${deviceId} process exited with code ${code}`);
        runningDevices.delete(deviceId);
      });

      deviceProcess.on('error', (err) => {
        console.error(`Device ${deviceId} process error:`, err);
        runningDevices.delete(deviceId);
      });

      // Log device startup
      deviceProcess.stdout.on('data', (data) => {
        console.log(`[${deviceType}] ${deviceId}: ${data.toString().trim()}`);
      });

      deviceProcess.stderr.on('data', (data) => {
        console.error(`[${deviceType}] ${deviceId} ERROR: ${data.toString().trim()}`);
      });

      console.log(`Started device ${deviceId} (${deviceType}) - PID: ${deviceProcess.pid}`);

    } catch (spawnError) {
      console.error('Failed to start device process:', spawnError);
      return res.status(500).json({ error: `Device script created but failed to start: ${spawnError.message}` });
    }

    res.json({
      success: true,
      deviceId,
      deviceType,
      scriptPath,
      message: `Device "${deviceId}" created and started successfully!`
    });
  } catch (e) {
    console.error('Device creation failed', e);
    res.status(500).json({ error: e.message });
  }
});

app.get('/devices/templates', (req, res) => {
  res.json({ templates: deviceFactory.DEVICE_TEMPLATES });
});

app.delete('/devices/:deviceId', (req, res) => {
  try {
    const { deviceId } = req.params;

    // Stop the device process if running
    if (runningDevices.has(deviceId)) {
      const deviceProcess = runningDevices.get(deviceId);
      deviceProcess.kill('SIGTERM');
      runningDevices.delete(deviceId);
      console.log(`Stopped device ${deviceId}`);
    }

    // Remove the device script file
    const scriptPath = path.join(__dirname, 'devices', `${deviceId}.js`);
    if (fs.existsSync(scriptPath)) {
      fs.unlinkSync(scriptPath);
    }

    res.json({ success: true, message: `Device "${deviceId}" removed successfully` });
  } catch (e) {
    console.error('Device removal failed', e);
    res.status(500).json({ error: e.message });
  }
});

app.get('/devices/running', (req, res) => {
  const running = Array.from(runningDevices.keys());
  res.json({ runningDevices: running });
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('Shutting down WattWise...');
  mqttClient.end(true);
  aedes.close(() => process.exit(0));
});

console.log('WattWise backend ready');

