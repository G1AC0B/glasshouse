'use strict';

// Expected movement at 200 ms between repeated downs on a Soundbar 700.
// Only the first estimate is shared. Each ARC session learns its own steps.
function profile() {
  return { '+': 1, '-': 1, '3': 2, '6': 8, '7': 10, '8': 16 };
}

function choose(model, distance) {
  // No measured upward hold curve. Never accelerate toward a louder level.
  if (distance > 0) return model['+'] > distance ? null : '+';
  if (model['-'] > -distance) return null;
  var best = '-';
  ['3', '6', '7', '8'].forEach(function (key) {
    var estimate = model[key];
    if (estimate > model[best] && estimate + Math.max(2, Math.ceil(estimate / 4)) <= -distance &&
        -distance >= Number(key) + 1) best = key;
  });
  return best;
}

// A target belongs to a single ARC session. Learn only from settled reads,
// never from the intermediate reports sent while a key is held.
function move(model, destination, step, done) {
  var before, command, direction, lastTarget, attempts = 0, still = 0;
  function next(level) {
    if (level === null) return done(false);
    var target = destination();
    var distance = target - level;
    if (command) {
      var movement = (level - before) * direction;
      if (movement < 0) return done(false);
      if (movement === 0) {
        if (++still >= 2) return done(false);
        if (command !== '+' && command !== '-') model[command] = 0;
      } else {
        still = 0;
        // Adapt immediately to a larger jump, more slowly to a smaller one.
        model[command] = Math.max(movement, (movement + model[command]) / 2);
      }
    }
    if (!distance) return done(true);
    if (target !== lastTarget) direction = 0;
    lastTarget = target;
    // Stop at an unreachable step instead of reversing and oscillating.
    if (direction && distance * direction < 0) return done(false);
    if (++attempts > 20) return done(false);
    direction = distance > 0 ? 1 : -1;
    command = choose(model, distance);
    if (!command) return done(false);
    before = level;
    step(command, next);
  }
  step('?', next);
}

module.exports = {profile: profile, move: move};
