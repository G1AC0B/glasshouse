'use strict';

// Expected movement at 200 ms between repeated downs on a Soundbar 700.
// Only the first estimate is shared. Each ARC session learns its own steps.
function profile() {
  return { '+': 1, '-': 1, '6': 8, '7': 10, '8': 16 };
}

function choose(model, distance) {
  // No measured upward hold curve. Never accelerate toward a louder level.
  if (distance > 0) return taps(model, '+', distance);
  if (model['-'] > -distance) return null;
  var best = '-';
  ['6', '7', '8'].forEach(function (key) {
    var estimate = model[key];
    if (estimate > model[best] && estimate + Math.max(2, Math.ceil(estimate / 4)) <= -distance &&
        -distance >= Number(key) + 1) best = key;
  });
  return best === '-' ? taps(model, '-', -distance) : best;
}

// Batch only discrete taps with a measured step. Leave one step of margin
// and recheck the receiver after at most three taps.
function taps(model, key, distance) {
  var size = Math.max(1, model[key]);
  if (size > distance) return null;
  if (!model[key + 'Known']) return key;
  if (distance >= 4 * size) return key + key + key;
  if (distance >= 3 * size) return key + key;
  return key;
}

// A target belongs to a single ARC session. Learn only from settled reads,
// never from the intermediate reports sent while a key is held.
function move(model, destination, step, done) {
  var before, command, direction, lastTarget, attempts = 0, still = 0;
  function next(level, sent) {
    if (level === null) return done(false, 'missing-status');
    var target = destination();
    var distance = target - level;
    if (command) {
      var movement = (level - before) * direction;
      if (movement < 0) return done(false, 'wrong-direction');
      var key = command.charAt(0);
      var tapped = key === '+' || key === '-';
      if (movement === 0) {
        if (++still >= 2) return done(false, 'no-movement');
        if (tapped) model[key + 'Known'] = false;
        else model[key] = 0;
      } else {
        still = 0;
        // Adapt immediately to a larger jump, more slowly to a smaller one.
        if (tapped) {
          movement /= sent || command.length;
          model[key + 'Known'] = true;
        }
        model[key] = Math.max(movement, (movement + model[key]) / 2);
      }
    }
    if (!distance) return done(true);
    if (target !== lastTarget) direction = 0;
    lastTarget = target;
    // Stop at an unreachable step instead of reversing and oscillating.
    if (direction && distance * direction < 0) return done(false, 'overshoot');
    if (++attempts > 20) return done(false, 'step-limit');
    direction = distance > 0 ? 1 : -1;
    command = choose(model, distance);
    if (!command) return done(false, 'unreachable-step');
    before = level;
    step(command, next);
  }
  step('?', next);
}

module.exports = {profile: profile, move: move};
