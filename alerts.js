/* alerts.js - simple EventEmitter wrapper for dashboard alerts */
const EventEmitter = require('events');

class Alerts extends EventEmitter {
  constructor(io) {
    super();
    this.io = io; // optional socket.io instance to forward messages
    this.on('info', msg => this._forward('info', msg));
    this.on('warning', msg => this._forward('warning', msg));
    this.on('critical', msg => this._forward('critical', msg));
  }

  _forward(level, msg) {
    const payload = { level, msg, ts: Date.now() };
    console.log(`[ALERT] [${level}] ${msg}`);
    if (this.io) this.io.emit('alert', payload);
  }
}

module.exports = Alerts;
