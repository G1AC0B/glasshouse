'use strict';

var assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
if (Number(process.versions.node.split('.')[0]) < 16) process.exit(0);

function part(file, start, end) {
  var src = fs.readFileSync(path.join(__dirname, '../server/assets/ui/', file + '.js'), 'utf8');
  var a = src.indexOf(start), b = src.indexOf(end, a);
  assert(a >= 0 && b > a, file);
  return src.slice(a, b);
}
var now = 1, nodes = {}, replies = [], errors = [], commands = [];
function noop() {}
function q(id) {
  if (!nodes[id]) nodes[id] = {
    style: {}, classList: {add: noop, remove: noop, toggle: noop}, setAttribute: function (key, value) { this[key] = value; },
    querySelectorAll: function () { return []; },
    addEventListener: function (event, fn) { this[event] = fn; },
    getBoundingClientRect: function () { return {left: 0, width: 100}; }
  };
  return nodes[id];
}
var ui = vm.createContext({q: q, Date: {now: function () { return now; }}, asleep: false,
  setTimeout: noop, tick: noop, setBusy: noop, clearErr: noop, remoteView: false,
  showErr: function (msg) { errors.push(msg); }, api: String, t: function (key, text) { return text; },
  fetch: function (url, opts) {
    commands.push(JSON.parse(opts.body));
    return new Promise(function (resolve, reject) {
      replies.push(function (response) {
        if (!response) return reject(new Error('offline'));
        resolve({json: function () { return response; }});
      });
    });
  }});
vm.runInContext(part('core', 'const leases =', 'let lastArOff') +
  part('controls', 'function applyOptimistic', 'let kbSynced') +
  part('controls', 'async function sendCommand', 'let lastPowerTimers') +
  part('controls', 'let volDragging', 'initBacklightSlider();') +
  'function render(d) {' + part('readouts', 'const muteState =', 'if (d.inputs &&') + '}', ui);

function report(level, expected, mode) {
  ui.render({sound_system_volume: level, sound_system_control: mode || 'target', volume: 8});
  assert.strictEqual(q('vol-slider').value, expected);
  assert.strictEqual(q('vol-fill').style.width, expected + '%');
  assert.strictEqual(q('hdr-vol-val').textContent, String(expected));
}
function checkBusy(busy) {
  ['vol-wrap', 'hdr-vol'].forEach(function (id) {
    assert.strictEqual(q(id)['aria-busy'], String(busy));
  });
}
function choose(value) {
  var e = {button: 0, clientX: value};
  q('vol-wrap').pointerdown(e);
  return q('vol-wrap').pointerup(e);
}
report(20, 20);
checkBusy(false);
var first = choose(30);
checkBusy(true);
now += 5000;
[21, 22, 23, 24, 25, 28].forEach(function (n) { report(n, 30); checkBusy(true); });
var next = choose(26);
replies.shift()({ok: false, reason: 'superseded'});
first.then(function () {
  checkBusy(true);
  report(27, 26);
  checkBusy(true);
  replies.shift()({ok: true});
  return next;
}).then(function () {
  checkBusy(false);
  report(27, 26);
  checkBusy(false);
  report(26, 26);
  report(25, 25);
  assert.deepStrictEqual(errors, []);
  var failed = choose(0);
  report(22, 0);
  checkBusy(true);
  replies.shift()({ok: false, reason: 'remote-key'});
  return failed;
}).then(function () {
  checkBusy(false);
  report(21, 21);
  var offline = choose(30);
  replies.shift()(null);
  return offline;
}).then(function () {
  checkBusy(false);
  report(22, 22);
  var lost = choose(30);
  report(undefined, 8, 'none');
  checkBusy(false);
  replies.shift()({ok: true});
  return lost;
}).then(function () {
  report(24, 24);
  var expired = choose(30);
  now += 31000;
  report(25, 25);
  checkBusy(false);
  replies.shift()({ok: true});
  return expired;
}).then(function () {
  report(25, 25);
  report(20, 20);
  var moving = choose(30);
  report(22, 30);
  var taps = [moving];
  [-1, 1, 1].forEach(function (step, i) {
    var expected = 29 + i;
    taps.push(ui.sendCommand('volumeStep', step));
    assert.deepStrictEqual(commands[commands.length - 1], {action: 'soundSystemVolume', value: expected});
    assert.strictEqual(q('vol-slider').value, expected);
    report(22, expected);
    replies.shift()({ok: false, reason: 'superseded'});
  });
  replies.shift()({ok: true});
  return Promise.all(taps);
}).then(function () {
  report(31, 31);
  checkBusy(false);
  var normal = ui.sendCommand('volumeStep', -1);
  assert.deepStrictEqual(commands.pop(), {action: 'volumeStep', value: -1});
  replies.shift()({ok: true});
  return normal;
}).then(function () {
  var zero = choose(0);
  var count = commands.length;
  ui.sendCommand('volumeStep', -1);
  assert.strictEqual(commands.length, count);
  replies.shift()({ok: true});
  return zero;
}).then(function () {
  console.log('test-cec-slider-ui.js passed');
}).catch(function (e) { console.error(e); process.exitCode = 1; });
