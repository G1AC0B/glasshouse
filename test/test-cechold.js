'use strict';

var assert = require('assert');
var clock = require('./fake-clock');
var levels = require('../server/lib/ceclevel');
clock.install();

// The C1 displays a prediction after 250 ms. A receiver can still be
// answering earlier presses while the key continues to repeat.
function hold(direction) {
  var shown = [];
  var tracker = levels.create({onLevel: function (r) { shown.push(r.level); }});
  function key() { tracker.receive({step: direction}); }
  function report(n) { tracker.receive(levels.status(30 + n * direction)); }
  report(0);
  key();
  setTimeout(key, 180);
  setTimeout(key, 360);
  setTimeout(key, 540);
  setTimeout(function () { report(2); }, 920);
  setTimeout(key, 1100);
  setTimeout(key, 1350);
  setTimeout(key, 1600);
  setTimeout(function () { report(5); }, 1800);
  setTimeout(function () {
    for (var i = 1; i < shown.length; i++) {
      assert((shown[i] - shown[i - 1]) * direction >= 0, 'reversed while held: ' + shown);
    }
    assert.strictEqual(shown[shown.length - 1], 30 + direction * 7);
  }, 2100);
  setTimeout(function () {
    assert.strictEqual(shown[shown.length - 1], 30 + direction * 5, 'settle once after release');
    tracker.stop();
  }, 2510);
}
// A hold can accelerate even when an isolated press moves just one level.
function tapAfterHold(direction) {
  var shown = [];
  var tracker = levels.create({onLevel: function (r) { shown.push(r.level); }});
  var start = direction > 0 ? 12 : 32;
  tracker.receive(levels.status(start + direction * 16));
  for (var i = 0; i < 8; i++) tracker.receive({step: -direction});
  tracker.receive(levels.status(start));
  tracker.receive({step: direction});
  setTimeout(function () {
    assert.strictEqual(shown[shown.length - 1], start + direction, 'one tap after a hold');
    tracker.receive(levels.status(start + direction));
    assert.deepEqual(shown.slice(1), [start, start + direction, start + direction]);
    tracker.stop();
  }, 920);
}
// The C1 reported 14 after one + from 13, then 13 after one -.
// A two-level estimate must not hide the evidence that corrects it.
function correctDoubleStep(direction) {
  var shown = [];
  var tracker = levels.create({onLevel: function (r) { shown.push(r.level); }});
  tracker.receive(levels.status(5));
  for (var i = 1; i <= 4; i++) {
    tracker.receive({step: 1});
    tracker.receive(levels.status(5 + 2 * i));
  }
  assert.strictEqual(tracker.stepSize(), 2);
  tracker.receive({step: direction});
  setTimeout(function () {
    assert.strictEqual(shown.pop(), 13 + 2 * direction);
    tracker.receive(levels.status(13 + direction));
    assert.strictEqual(tracker.stepSize(), 1);
    assert.strictEqual(shown.pop(), 13 + direction);
    tracker.receive({step: -direction});
  }, 920);
  setTimeout(function () {
    assert.strictEqual(shown.pop(), 13);
    tracker.stop();
  }, 1300);
}
correctDoubleStep(1);
correctDoubleStep(-1);
tapAfterHold(1);
tapAfterHold(-1);
hold(1);
hold(-1);
setTimeout(function () { console.log('test-cechold.js passed'); }, 2600);
