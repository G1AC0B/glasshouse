'use strict';

var assert = require('assert');
var EventEmitter = require('events').EventEmitter;
var clock = require('./fake-clock');
var device = require('../server/lib/cecdevice');
var bar = require('../server/lib/speakerbar');
var controls = require('../server/lib/controls');
var util = require('../server/lib/util');
clock.install();

var child, output, writes = [], results = [], writable = false, ended = false;
function send(kind, value) {
  child.stdout.emit('data', util.toBuffer([kind.charCodeAt(0)]));
  child.stdout.emit('data', util.toBuffer([value]));
}
function launch() {
  child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stdin = new EventEmitter();
  child.stdin.end = function () { ended = true; };
  child.stdin.write = function (cmd) { writes.push(cmd); };
  return child;
}
function Subscription(uri, payload, app, handlers) { output = handlers.message; }
Subscription.prototype.start = Subscription.prototype.stop = function () {};

device.init({probe: function (done) { done('W'); }, writable: function () { return writable; },
  pathsReady: function () { return true; }, launch: launch});
device.detect();
var muted = [], initial = [], reasons = [];
bar.init({cecVolume: require('../server/lib/cecvolume'), learnedWaitMs: function () { return 0; },
  setLevel: function (level, mute, quiet) { if (quiet) initial.push(level); },
  muted: function (level, sonos) { assert.strictEqual(sonos, false); muted.push(level); },
  device: device, subscription: Subscription, enabled: function () { return true; }});
controls.init({config: {allowControl: true}, setSoundSystemTarget: bar.setTarget,
  luna: function () { throw Error('A receiver command must never reach LG setVolume'); }});
function set(value) {
  controls.doControl('soundSystemVolume', value, function (r) { results.push(r.ok); reasons.push(r.reason); });
}
bar.refresh();
assert.strictEqual(writes.length, 0);
output({settings: {soundOutput: 'external_arc'}});
assert.deepEqual(writes, ['?']);
send('R', 21);
assert.strictEqual(bar.level(), 21);
assert.strictEqual(bar.deviceControl(), 'steps');
assert.deepEqual(initial, [21]);
assert.strictEqual(bar.keySeen(), false);
// Four physical presses moved two points. As on the LG log, the next
// pair should display one step even before the next audio status arrives.
for (var i = 0; i < 4; i++) send('K', 0x41);
send('L', 23);
assert.strictEqual(bar.keySeen(), true);
send('K', 0x41);
assert.strictEqual(bar.level(), 23);
send('K', 0x41);
assert.strictEqual(bar.level(), 24);
send('L', 23);
assert.strictEqual(bar.level(), 24, 'a late report waits for the keys to settle');
assert.deepEqual(writes, ['?'], 'physical keys never trigger queries or automated presses');
send('L', 21 | 128);
assert.deepEqual(muted, [21]);
assert.strictEqual(device.muted(), true);
send('L', 21);
set(11);
assert.strictEqual(results.pop(), false);
writable = true;
assert.strictEqual(bar.deviceControl(), 'target');
send('L', 149);
set(11);
assert.strictEqual(results.pop(), false);
send('L', 21);
set(101);
set(1.5);
assert.deepEqual(results, [false,false]);
results = [];
// A stale level costs one read. A new destination before it arrives
// replaces the pending one without sending a key in the old direction.
setTimeout(function () {
  set(30);
  set(11);
  assert.strictEqual(results.pop(), false);
  assert.strictEqual(reasons.pop(), 'superseded');
  assert.deepEqual(writes, ['?', '?']);
  send('R', 21);
  assert.strictEqual(writes.pop(), '6');
  send('L', 16);
  assert.strictEqual(results.length, 0, 'intermediate reports cannot complete a move');
  send('K', 66);
  assert.strictEqual(writes.pop(), 'x');
  assert.strictEqual(results.pop(), false);
  assert.strictEqual(reasons.pop(), 'remote-key');
  send('E', 0);
  assert.strictEqual(bar.level(), -1);
  send('L', 21);
  writes = [];
  set(20);
  assert.deepEqual(writes, ['-'], 'use a recent actual level');
  send('D', 0);
  send('L', 20);
  assert.strictEqual(results.pop(), true, 'the report confirms the tap without a query');
  set(16);
  send('D', 0);
  send('D', 0);
  send('L', 18);
  send('D', 0);
  assert.deepEqual(writes, ['-', '-', '-', '-']);
  assert.strictEqual(results.length, 0);
  setTimeout(function () {
    assert.strictEqual(writes.pop(), '?');
    send('R', 17);
    assert.strictEqual(writes.pop(), '-');
    send('D', 0);
    setTimeout(function () {
      assert.strictEqual(writes.pop(), '?', 'missing single tap report gets a query');
      send('R', 16);
      assert.strictEqual(results.pop(), true);
      set(15);
      output({settings: {soundOutput: 'tv_speaker'}});
      assert(ended);
      assert.strictEqual(results.pop(), false);
      assert.strictEqual(bar.deviceControl(), null);
      send('R', 20);
      set(11);
      assert.strictEqual(results.pop(), false);
      assert.strictEqual(bar.level(), -1);
      output({settings: {soundOutput: 'external_arc_sound_mode_sync'}});
      assert.strictEqual(writes.pop(), '?');
      assert.strictEqual(bar.keySeen(), false);
      assert.strictEqual(bar.level(), -1);
      send('R', 42);
      assert.deepEqual(initial, [21, 21, 42]);
      send('K', 0x42);
      assert.strictEqual(bar.level(), 42, 'a new session has no learned step');
      bar.stop();
      testUpwardTarget();
    }, 901);
  }, 251);
}, 2001);

// Replay a 23 to 32 request with the C1's query and release times. Delayed
// intermediate reports must not start another group while a query is pending.
function testUpwardTarget() {
  writes = [];
  writable = true;
  bar.refresh();
  output({settings: {soundOutput: 'external_arc'}});
  send('R', 23);
  var level = 23, queries = 0, taps = 0;
  child.stdin.write = function (cmd) {
    if (cmd === '?') {
      queries++;
      setTimeout(function () { send('R', level); }, 660);
      return;
    }
    assert.strictEqual(cmd, '+');
    assert(++taps <= 9);
    setTimeout(function () {
      var atRelease = ++level;
      send('D', 0);
      setTimeout(function () { send('L', atRelease); }, 760);
    }, 162);
  };
  setTimeout(function () {
    var started = Date.now();
    bar.setTarget(32, function (answer) {
      assert.strictEqual(answer.ok, true);
      assert.strictEqual(level, 32);
      assert.strictEqual(taps, 9);
      assert.strictEqual(queries, 3);
      console.log('Simulated 23 to 32: ' + (Date.now() - started) + ' ms');
      bar.stop();
      console.log('test-cecdevice.js passed');
    });
  }, 2100);
}
