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
hold(1);
hold(-1);
setTimeout(function () { console.log('test-cechold.js passed'); }, 2600);
