'use strict';

var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var clock = require('./fake-clock');
var device = require('../server/lib/cecdevice');
var bar = require('../server/lib/speakerbar');
var util = require('../server/lib/util');
clock.install();

var paired = true, present = false, log = false, mode = '', probes = 0, writable = false;
var output, child, writes = [], launches = 0, ended = 0;
function launch() {
  launches++;
  child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stdin = new EventEmitter();
  child.stdin.write = function (cmd) { writes.push(cmd); };
  child.stdin.end = function () { ended++; };
  return child;
}
function status(kind, level) {
  child.stdout.emit('data', util.toBuffer([kind.charCodeAt(0), level]));
}
function Subscription(uri, payload, app, handlers) { output = handlers.message; }
Subscription.prototype.start = Subscription.prototype.stop = function () {};
function source() {
  return {
    active: false, target: function () { return paired; }, hasLog: function () { return log; },
    start: function (opts) { this.active = true; this.report = opts.onLevel; },
    stop: function () { this.active = false; }
  };
}
var lg = source(), sonos = source();
device.init({
  pathsReady: function () { return present; },
  probe: function (done) { probes++; done(mode); },
  writable: function () { return writable; },
  changed: bar.refresh, launch: launch
});
bar.init({cecVolume: lg, sonosVolume: sonos, device: device, subscription: Subscription,
  enabled: function () { return true; }});
bar.refresh();
device.watch(lg.hasLog);
output({settings: {soundOutput: 'external_arc'}});
assert(sonos.active);
assert.strictEqual(probes, 0, 'missing device or binary');
present = true;
device.detect();
device.detect();
assert.strictEqual(probes, 1, 'a failed probe backs off');
assert(sonos.active);
present = false;
device.detect();
mode = 'R';
present = true;
device.detect();
device.detect();
assert.strictEqual(probes, 2, 'successful probe is cached');
assert(sonos.active, 'adapter discovery leaves the paired receiver in control');
assert.strictEqual(launches, 0);
sonos.report({level: 23, muted: false});
paired = false;
bar.refresh();
assert.strictEqual(bar.level(), -1);
assert(!sonos.active);
assert.strictEqual(device.canTransmit(), false);
assert.deepEqual(writes, [], 'no status requests on a monitor-only adapter');
status('L', 28);
assert.strictEqual(bar.level(), 28);
assert.strictEqual(bar.deviceControl(), 'steps');
child.emit('exit', 1);
assert(lg.active, 'wait for a late LG log after monitor failure');
assert.strictEqual(bar.level(), -1);
present = false;
device.detect();
mode = 'W';
present = true;
device.detect();
assert.deepEqual(writes, ['?']);
status('R', 21);
assert.strictEqual(bar.level(), 21);
log = true;
setTimeout(function () {
  assert(lg.active, 'the LG log appeared after boot');
  assert.strictEqual(launches, 2);
  assert.strictEqual(ended, 2, 'no helper while the log suffices');
  lg.report({level: 18, muted: false});
  assert.strictEqual(bar.deviceControl(), null);
  writable = true;
  bar.refresh();
  assert.strictEqual(launches, 3);
  assert.strictEqual(bar.deviceControl(), 'steps');
  status('R', 17);
  assert.strictEqual(bar.level(), 18, 'control replies never replace the LG log');
  assert.strictEqual(bar.deviceControl(), 'target');
  var result;
  bar.setTarget(16, function (r) { result = r.ok; });
  writable = false;
  bar.refresh();
  assert.strictEqual(result, false, 'disabling the slider cancels a target');
  assert.strictEqual(ended, 3);
  assert(lg.active);
  writable = true;
  bar.refresh();
  status('R', 18);
  bar.setTarget(17, function (r) { result = r.reason; });
  paired = true;
  bar.refresh();
  assert.strictEqual(result, 'session-ended');
  assert(sonos.active && !lg.active);
  assert.strictEqual(ended, 4);
  sonos.report({level: 34, muted: false});
  assert.strictEqual(bar.deviceControl(), null);
  sonos.report({level: -1, muted: false});
  assert.strictEqual(bar.level(), -1);
  assert(sonos.active && !lg.active, 'a network failure keeps the pairing');
  writable = false;
  paired = false;
  bar.refresh();
  assert(lg.active && !sonos.active);
  output({settings: {soundOutput: 'tv_speaker'}});
  writable = true;
  bar.refresh();
  assert.strictEqual(launches, 4, 'no helper off ARC');
  bar.stop();
  console.log('test-cecdiscovery.js passed');
}, 10001);
