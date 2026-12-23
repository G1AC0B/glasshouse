'use strict';
var assert = require('assert');
var control = require('../server/lib/cectarget');
var model = control.profile();

function run(target, levels, expected, success) {
  var sent = [], result;
  control.move(model, function () { return target; }, function (command, next) {
    sent.push(command);
    assert(levels.length);
    next(levels.shift());
  }, function (ok) { result = ok; });
  assert.strictEqual(result, success);
  assert.strictEqual(sent.join(''), expected);
  assert.strictEqual(levels.length, 0);
}
run(30, [30], '?', true);
run(10, [32, 16, 14, 12, 11, 10], '?833--', true);
run(15, [30, 17, 16, 15], '?7--', true);
assert.strictEqual(model['7'], 13);
run(15, [30, 22, 20, 18, 17, 16, 15], '?633---', true);
run(32, [30,31,32], '?++', true);
run(33, [30,32], '?+', false); // a receiver with two-point steps
run(15, [17,17,17], '?--', false);
run(15, [17,18], '?-', false);
run(15, [17,14], '?-', false);
run(15, [null], '?', false);
model = control.profile();
run(90, Array.apply(null, Array(21)).map(function (_, i) { return i; }), '?' + Array(21).join('+'), false);
console.log('test-cectarget.js passed');
