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

device.init({enabled: function () { return true; }, writable: function () { return writable; },
  pathsReady: function () { return true; }, launch: launch});
bar.init({cecVolume: {}, device: device, subscription: Subscription, enabled: function () { return true; }});
controls.init({config: {allowControl: true}, setSoundSystemTarget: bar.setTarget,
  luna: function () { throw Error('A receiver command must never reach LG setVolume'); }});
function set(value) {
  controls.doControl('soundSystemVolume', value, function (r) { results.push(r.ok); });
}
bar.refresh();
assert.strictEqual(writes.length, 0);
output({settings: {soundOutput: 'external_arc'}});
assert.deepEqual(writes, ['?']);
send('R', 21);
assert.strictEqual(bar.level(), 21);
assert.strictEqual(bar.deviceControl(), 'steps');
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
set(30);
set(11);
assert.strictEqual(results.pop(), false);
send('R', 21);
setTimeout(function () {
  assert.deepEqual(writes, ['?', '?', '?']);
  send('R', 21);
  assert.strictEqual(writes.pop(), '6');
  send('L', 16);
  send('K', 66);
  assert.strictEqual(writes.pop(), 'x');
  assert.strictEqual(results.pop(), false);
  send('E', 0);
  assert.strictEqual(bar.level(), -1);
  send('L', 21);
  set(20);
  send('R', 21);
  setTimeout(function () {
    send('R', 21);
    assert.strictEqual(writes.pop(), '-');
    send('D', 0);
    setTimeout(function () {
      assert.strictEqual(writes.pop(), '?');
      send('R', 20);
      setTimeout(function () {
        assert.strictEqual(writes.pop(), '?');
        send('R', 20);
        assert.strictEqual(results.pop(), true);
        set(15);
        send('R', 20);
        output({settings: {soundOutput: 'tv_speaker'}});
        assert(ended);
        assert.strictEqual(results.pop(), false);
        assert.strictEqual(bar.deviceControl(), null);
        send('R', 20);
        set(11);
        assert.strictEqual(results.pop(), false);
        assert.strictEqual(bar.level(), -1);
        bar.stop();
        console.log('test-cecdevice.js passed');
      }, 201);
    }, 651);
  }, 201);
}, 201);
