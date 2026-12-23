/* The LG log and the Linux monitor supply the same CEC keys and audio reports.
 * Estimates are for the bar only. The target controller needs actual replies.
 */
'use strict';

// How long a volume key's level waits for the receiver's own report before it is shown.
var STEP_WAIT_MS = 250;
// The steps a receiver is taken to have: the learned one is the nearest of these.
var STEPS = [0.5, 1, 2];
// Keys counted towards the step before the count is halved, so a change of receiver is learned again.
var LEARN_KEYS = 40;
// Keys counted before a step is taken from them.
var LEARN_FROM = 4;
// A delayed report behind the last displayed step, in the way
// the keys are going, answers a key already passed, and is held back until
// SETTLE_MS after the last key or report, when the last report is shown.
var SETTLE_MS = 700;

function status(value) {
  // 0x7f means unknown. Levels 101 to 126 are reserved.
  if ((value & 127) > 100) return null;
  return { level: value & 127, muted: !!(value & 128) };
}

function key(code) {
  if (code === 0x41) return { step: 1 };
  if (code === 0x42) return { step: -1 };
  return null;
}

function create(opts) {
  var onLevel = typeof opts.onLevel === 'function' ? opts.onLevel : null;
  var current = -1;            // the level last reported, stepped by the TV's volume keys since; -1 not known
  var reported = -1;           // the level last reported; -1 not known
  var keys = 0;                // volume keys sent since that report, up less down
  var presses = 0;             // actual key frames, including changes of direction
  var keySeen = false;         // the TV has sent a volume key since the start
  var stepSize = 1;            // how far the receiver moves for one key, as learned
  var learnKeys = 0;           // keys and levels moved over the reports learned from
  var learnMoved = 0;
  var doubleSteps = 0;
  var stepWaitMs = typeof opts.stepWaitMs === 'number' ? opts.stepWaitMs : STEP_WAIT_MS;
  var learnedWaitMs = typeof opts.learnedWaitMs === 'number' ? opts.learnedWaitMs : stepWaitMs;
  var stepTimer = null;
  var settleTimer = null;
  var lastShown = -1;        // the level last handed on
  var lastDir = 0;           // the way the last key went, 1 or -1

  /*
   * Learns the receiver's step from a report: the levels moved since the last
   * one, the way the keys sent between them went, over the keys, summed over
   * every report that followed keys. One key alone says little (a half step may
   * report as no move, or a whole one), and a report sent while a held key is
   * still being answered reads short, the rest showing in the next report: the
   * sums even both out. Reports at either end of the scale, where the receiver
   * could not move, are left out. Taken once LEARN_FROM keys have been counted.
   */
  function learn(level) {
    if (reported < 0 || !keys) return;
    if (level === 0 || level === 100 || reported === 0 || reported === 100) return;
    var count = Math.abs(keys);
    var moved = keys > 0 ? level - reported : reported - level;
    // A held key can move 16 levels in eight repeats. Only reports for
    // individual keys can establish that a tap moves two levels.
    if (count !== presses || moved < 0 || moved > Math.max(2, count)) return;
    if (count === 1) doubleSteps = moved === 2 ? doubleSteps + 1 : 0;
    learnKeys += count;
    learnMoved += moved;
    if (learnKeys < LEARN_FROM) return;
    var ratio = learnMoved / learnKeys;
    var best = STEPS[0];
    for (var i = 1; i < STEPS.length; i++) {
      if (Math.abs(STEPS[i] - ratio) < Math.abs(best - ratio)) best = STEPS[i];
    }
    stepSize = best === 2 && doubleSteps < LEARN_FROM ? 1 : best;
    if (learnKeys > LEARN_KEYS) { learnKeys /= 2; learnMoved /= 2; }
  }

  // The level the keys have moved it to, shown no further from the last report than they have moved it in whole steps.
  function shownLevel() {
    var moved = current - reported;
    return reported + (moved > 0 ? Math.floor(moved) : Math.ceil(moved));
  }

  function cancelStep() {
    if (stepTimer) { clearTimeout(stepTimer); stepTimer = null; }
  }

  function cancelSettle() {
    if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
  }

  function emit(level, muted) {
    lastShown = level;
    if (onLevel) onLevel({ level: level, muted: muted });
  }

  // The keys have stopped: the receiver's last report is what it is at.
  function settle() {
    settleTimer = null;
    if (reported < 0) return;
    current = reported;
    keys = 0;
    presses = 0;
    if (reported !== lastShown) emit(reported, false);
  }

  function armSettle() {
    cancelSettle();
    settleTimer = setTimeout(settle, SETTLE_MS);
    if (settleTimer.unref) settleTimer.unref();
  }

  function showStep() {
    stepTimer = null;
    if (!keys || reported < 0) return;
    emit(shownLevel(), false);
  }

  // An explicit reply supersedes any prediction still on screen.
  function receive(r, confirmed) {
    if (r.step) {
      keySeen = true;
      // Only from a level reported first; the next report corrects any drift.
      if (reported < 0) return;
      if (settleTimer) {
        if (lastDir === r.step) armSettle();
        else cancelSettle();
      }
      presses++;
      keys += r.step;
      lastDir = r.step;
      current = Math.max(0, Math.min(100, current + r.step * stepSize));
      // A learned step is the receiver's own, so its level can be shown without the wait where asked.
      var wait = learnKeys >= LEARN_FROM ? learnedWaitMs : stepWaitMs;
      if (wait <= 0) {
        // Each key, one back to the reported level among them, which the timer has no need to show.
        cancelStep();
        emit(shownLevel(), false);
      } else if (!stepTimer) {
        stepTimer = setTimeout(showStep, wait);
        if (stepTimer.unref) stepTimer.unref();
      }
      return;
    }
    // A one-level reply to a single key can disprove a learned double
    // step. Treating it as a late hold report would keep that step forever.
    var singleStep = presses === 1 && stepSize === 2 && r.level === reported + lastDir;
    if (!singleStep && !confirmed && !r.muted && keys && lastShown >= 0 && (lastShown - r.level) * lastDir > 0) {
      // Behind the keys already shown: the bar does not go back. The keys it
      // has not answered yet are counted from it, to the level shown. Nothing
      // is learned from it: it answers fewer keys than were sent.
      reported = r.level;
      // Keep any later keys still waiting for the display timer.
      if (!stepTimer) current = lastShown;
      keys = lastDir * Math.max(1, Math.round(Math.abs(current - r.level) / stepSize));
      armSettle();
      return;
    }
    cancelStep();
    if (!settleTimer && !confirmed && !r.muted) learn(r.level);
    cancelSettle();
    reported = r.level;
    current = r.level;
    keys = 0;
    presses = 0;
    lastShown = r.level;
    if (onLevel) onLevel(r);
  }

  function stop() {
    cancelStep();
    cancelSettle();
    onLevel = null;
  }

  return { receive: receive, stop: stop, keySeen: function () { return keySeen; },
    stepSize: function () { return stepSize; } };
}

module.exports = { create: create, key: key, status: status };
