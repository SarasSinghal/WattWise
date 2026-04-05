# WattWise

WattWise is a simulated smart IoT home energy-monitoring project using Node.js, MQTT, and a web dashboard. It includes a Safety Engine that detects overloads and spikes, an energy/cost calculator, and a simple Voice Assistant integration.

Quick start (Windows):

1. Open a PowerShell in the project folder:

   cd "c:\Users\Admin\OneDrive\Desktop\new\WattWise"

2. Install dependencies:

   npm install

3. Start the backend server (this starts an MQTT broker and the web dashboard):

   npm start

4. In separate terminals you can start simulated devices:

   npm run device:bulb
   npm run device:fan
   npm run device:ac

5. Open the dashboard in your browser:

   http://localhost:3000

Features:
- Simulated devices publish power telemetry to MQTT
- Server runs Safety Engine (monitor.js) and forwards alerts to the dashboard
- Dashboard allows manual ON/OFF control and shows energy consumed and estimated cost
- Voice Assistant: click the Toggle Voice Assistant button and speak commands like "turn off AC" or "status of fan"

Monthly Reports:
- You can generate a monthly consumption report (JSON) containing per-device kWh, estimated cost, total kWh, total cost and three tailored recommendations.
- To generate a report, call the endpoint: GET /report/generate (e.g. http://localhost:3000/report/generate). The generated report will also be saved into the `reports/` folder.
- To list available reports: GET /reports
- To fetch a specific saved report: GET /report/<filename.json>

Files:
- `server.js` — main backend server + embedded MQTT broker
- `monitor.js` — Safety Engine and energy accounting
- `alerts.js` — alert forwarding to socket.io
- `thresholds.json` — device thresholds and electricity rate
- `devices/` — simulated device scripts
- `public/` — dashboard UI + voice client

Notes:
- The MQTT broker exposes a WebSocket at ws://localhost:3000/mqtt for the browser client.
- The electricity rate is in `thresholds.json` (electricityRate in $/kWh).
