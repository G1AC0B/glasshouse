'use strict';

var fs = require('fs');
var childProcess = require('child_process');
var target = require('./cectarget');
var levels = require('./ceclevel');
var now = require('./util').monotonicMs;
// On the C1 a single key was reported after 914-927 ms, including the
// press and release. A separate status query cost another 660 ms.
var REPORT_WAIT = 900;
var RECENT_MS = 2000;
var executable = __dirname + '/../bin/cecvolume';
var launch, writable, session, pathsReady, probe, changed;
var mode = '', checking = false, retryAt = 0, watchTimer = null, generation = 0;

function prepare() {
  // The IPK installer can leave payload files without execute permission.
  try { fs.chmodSync(executable, parseInt('755', 8)); } catch (e) {}
}

function init(opts) {
  stop();
  generation++;
  if (watchTimer) clearInterval(watchTimer);
  mode = '';
  checking = false;
  retryAt = 0;
  changed = opts.changed || function () {};
  launch = opts.launch || function () {
    return childProcess.spawn(executable, [], {stdio: ['pipe', 'pipe', 'ignore']});
  };
  probe = opts.probe || function (done) {
    prepare();
    childProcess.execFile(executable, ['--probe'], {timeout: 2000, maxBuffer: 1024}, function (err, output) {
      done(err ? '' : String(output));
    });
  };
  pathsReady = opts.pathsReady || function () {
    return fs.existsSync(executable) && fs.existsSync('/dev/cec0');
  };
  writable = opts.writable;
}

function setMode(next) {
  if (next === mode) return;
  mode = next;
  if (!mode) stop();
  changed();
}

// The device node and LG's log can both appear late during boot. Cache a
// successful probe until the node disappears or the running helper fails.
function detect() {
  if (checking) return;
  if (!pathsReady()) {
    retryAt = 0;
    return setMode('');
  }
  if (mode || Date.now() < retryAt) return;
  checking = true;
  var current = generation;
  function result(value) {
    if (current !== generation || !checking) return;
    checking = false;
    if ((value === 'R' || value === 'W') && pathsReady()) setMode(value);
    else retryAt = Date.now() + 60000;
  }
  try { probe(result); } catch (e) { result(''); }
}

function watch(hasLog) {
  var log = hasLog();
  detect();
  watchTimer = setInterval(function () {
    var now = hasLog();
    if (log !== now) {
      log = now;
      changed();
    }
    detect();
  }, 10000);
  if (watchTimer.unref) watchTimer.unref();
}

function available() { return !!mode; }
function canTransmit() { return mode === 'W'; }
function controlEnabled() { return canTransmit() && writable(); }

function canSet() {
  return !!session && session.ready && !session.muted && controlEnabled();
}

function disableControl() {
  if (session) cancel(session, 'disabled');
}

function unavailable() {
  retryAt = Date.now() + 60000;
  setMode('');
}

function cancel(s, reason) {
  if (!s.job) return;
  var job = s.job;
  s.job = null;
  clearTimeout(job.deadline);
  clearTimeout(job.timer);
  if (job.pressing && !s.closed) s.child.stdin.write('x');
  job.done({ok: false, reason: reason, level: s.level});
}

function stop() {
  var s = session;
  session = null;
  if (!s) return;
  s.closed = true;
  s.tracker.stop();
  cancel(s, 'session-ended');
  clearTimeout(s.retry);
  // EOF wakes the helper even in a hold, so it can release before exiting.
  s.child.stdin.end();
}

function lost(s) {
  s.ready = false;
  s.fresh = false;
  s.model = target.profile();
  cancel(s, 'missing-status');
  s.tracker.stop();
  if (!s.closed) s.tracker = levels.create(s.opts);
  s.opts.onLevel({level: -1, muted: false});
}

function receive(s, kind, value) {
  if (session !== s) return;
  var job = s.job;
  if (kind === 'K') {
    s.fresh = false;
    var key = levels.key(value);
    if (key) s.tracker.receive(key);
    return cancel(s, 'remote-key');
  }
  if (kind === 'E') {
    lost(s);
    if (!s.retry && s.retries++ < 3) {
      s.retry = setTimeout(function () {
        s.retry = null;
        if (s === session && !s.ready) s.child.stdin.write('?');
      }, 3000);
    }
    return;
  }
  if (kind === 'D') {
    if (!job || !job.pressing) return;
    job.pressing = false;
    // Each tap has its own release. Stop the batch at a new destination,
    // a conflicting report or a change of output.
    if (job.remaining && job.planned === job.target && canSet() &&
        (job.target - s.level) * job.direction > 0) {
      job.remaining--;
      job.sent++;
      job.pressing = true;
      s.child.stdin.write(job.command);
      return;
    }
    job.timer = setTimeout(function () {
      if (s.job !== job) return;
      job.query = true;
      s.child.stdin.write('?');
    }, job.single ? REPORT_WAIT : 250);
    return;
  }
  if (kind !== 'R' && kind !== 'L') return;
  var report = levels.status(value);
  if (!report) return lost(s);
  var level = report.level;
  if (!s.ready && !s.tracker.keySeen() && !job) report.quiet = true;
  s.ready = true;
  s.retries = 0;
  s.muted = report.muted;
  s.level = level;
  s.received = now();
  s.fresh = !job;
  s.tracker.receive(report, kind === 'R');
  if (!job || s.job !== job) return;
  if (s.muted) return cancel(s, 'muted');
  // A single released key can be confirmed by its own report. A held key
  // can still accelerate after a report, so always query after its release.
  if (job.pressing) return;
  if (job.query) {
    if (kind !== 'R') return;
  } else if (!job.single || (level - job.before) * job.direction <= 0) return;
  clearTimeout(job.timer);
  s.fresh = true;
  job.next(level, job.sent);
}

function start(opts) {
  stop();
  var child;
  if (!available()) return;
  try { child = launch(); } catch (e) { return unavailable(); }
  var s = session = {child: child, opts: opts, tracker: levels.create(opts), model: target.profile(), retries: 0,
    ready: false, closed: false, muted: false, job: null, retry: null};
  function failed() {
    if (session !== s) return;
    unavailable();
  }
  child.on('error', failed);
  child.on('exit', failed);
  child.stdin.on('error', failed);
  child.stdout.on('error', failed);
  var kind = '';
  child.stdout.on('data', function (chunk) {
    for (var i = 0; i < chunk.length; i++) {
      if (!kind) kind = String.fromCharCode(chunk[i]);
      else { receive(s, kind, chunk[i]); kind = ''; }
    }
  });
  if (canTransmit()) child.stdin.write('?');
}

function setVolume(value, done) {
  var s = session;
  if (!canSet() || typeof value !== 'number' || value % 1 !== 0 || value < 0 || value > 100)
    return done({ok: false, reason: 'invalid-target'});
  if (s.job) {
    // Replace the destination at a feedback boundary. Never queue another
    // press while the previous command is still on the bus.
    var previous = s.job.done;
    s.job.done = done;
    s.job.target = value;
    previous({ok: false, reason: 'superseded'});
    return;
  }
  var job = s.job = {done: done, target: value, pressing: false, deadline: null, timer: null, next: null,
    before: s.level, direction: 0, planned: value, single: false, query: false, sent: 0, remaining: 0, command: ''};
  job.deadline = setTimeout(function () { if (s.job === job) cancel(s, 'timeout'); }, 30000);
  target.move(s.model, function () { return job.target; }, function (cmd, next) {
    if (s.job !== job) return;
    if (!canSet() || session !== s) return cancel(s, 'disabled');
    if (cmd === '?' && s.fresh && now() - s.received <= RECENT_MS) return next(s.level);
    job.query = cmd === '?';
    job.pressing = !job.query;
    job.next = next;
    job.before = s.level;
    job.direction = cmd.charAt(0) === '+' ? 1 : -1;
    job.planned = job.target;
    job.single = cmd === '+' || cmd === '-';
    job.sent = 1;
    job.remaining = cmd.length - 1;
    job.command = cmd.charAt(0);
    s.fresh = false;
    s.child.stdin.write(job.command);
  }, function (ok, reason) {
    clearTimeout(job.deadline);
    s.job = null;
    job.done({ok: ok, reason: reason, level: s.level});
  });
}

module.exports = {init: init, watch: watch, detect: detect, canTransmit: canTransmit,
  controlEnabled: controlEnabled, disableControl: disableControl, available: available, start: start, stop: stop,
  muted: function () { return !!session && session.muted; },
  keySeen: function () { return !!session && session.tracker.keySeen(); }, canSet: canSet, setVolume: setVolume};
