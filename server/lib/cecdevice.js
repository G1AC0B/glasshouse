'use strict';

var fs = require('fs');
var spawn = require('child_process').spawn;
var target = require('./cectarget');
var executable = __dirname + '/../bin/cecvolume';
var launch, enabled, writable, session, pathsReady;

function init(opts) {
  stop();
  launch = opts.launch || function () { return spawn(executable, [], {stdio: ['pipe', 'pipe', 'ignore']}); };
  pathsReady = opts.pathsReady || function () {
    return fs.existsSync(executable) && fs.existsSync('/dev/cec0');
  };
  enabled = opts.enabled;
  writable = opts.writable;
}

function available() {
  return !!enabled && enabled() && pathsReady();
}

function canSet() {
  return !!session && session.ready && !session.muted && available() && writable();
}

function cancel(s) {
  if (!s.job) return;
  var job = s.job;
  s.job = null;
  clearTimeout(job.deadline);
  clearTimeout(job.timer);
  if (job.pressing && !s.closed) s.child.stdin.write('x');
  job.done({ok: false});
}

function stop() {
  var s = session;
  session = null;
  if (!s) return;
  s.closed = true;
  cancel(s);
  clearTimeout(s.retry);
  // EOF wakes the helper even in a hold, so it can release before exiting.
  s.child.stdin.end();
}

function lost(s) {
  s.ready = false;
  s.model = target.profile();
  cancel(s);
  s.report({level: -1, muted: false});
}

function receive(s, kind, value) {
  if (session !== s) return;
  var job = s.job;
  if (kind === 'K') {
    s.key = true;
    return cancel(s);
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
    job.timer = setTimeout(function () {
      if (s.job === job) s.child.stdin.write('?');
    }, 650);
    return;
  }
  if (kind !== 'R' && kind !== 'L') return;
  var level = value & 127;
  if (level > 100) return lost(s);
  var quiet = !s.ready && !s.key && !job;
  s.ready = true;
  s.retries = 0;
  s.muted = !!(value & 128);
  s.report({level: level, muted: s.muted, quiet: quiet});
  if (!job || s.job !== job) return;
  if (s.muted) return cancel(s);
  if (kind !== 'R' || job.pressing) return;
  if (job.first === undefined) {
    job.first = level;
    job.timer = setTimeout(function () {
      if (s.job === job) s.child.stdin.write('?');
    }, 200);
  } else if (job.first !== level) cancel(s);
  else job.next(level);
}

function start(opts) {
  stop();
  var child;
  try { child = launch(); } catch (e) { return; }
  var s = session = {child: child, report: opts.onLevel, model: target.profile(), retries: 0,
    ready: false, key: false, closed: false, muted: false, job: null, retry: null};
  function failed() {
    if (session !== s) return;
    stop();
    lost(s);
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
  child.stdin.write('?');
}

function setVolume(value, done) {
  var s = session;
  if (!canSet() || typeof value !== 'number' || value % 1 !== 0 || value < 0 || value > 100)
    return done({ok: false});
  if (s.job) {
    // Replace the destination at a feedback boundary. Never queue another
    // press while the previous command is still on the bus.
    var previous = s.job.done;
    s.job.done = done;
    s.job.target = value;
    previous({ok: false});
    return;
  }
  var job = s.job = {done: done, target: value, pressing: false, deadline: null, timer: null, first: undefined, next: null};
  job.deadline = setTimeout(function () { if (s.job === job) cancel(s); }, 30000);
  target.move(s.model, function () { return job.target; }, function (cmd, next) {
    if (s.job !== job) return;
    if (!canSet() || session !== s) return cancel(s);
    job.first = undefined;
    job.next = next;
    job.pressing = cmd !== '?';
    s.child.stdin.write(cmd);
  }, function (ok) {
    clearTimeout(job.deadline);
    s.job = null;
    job.done({ok: ok});
  });
}

module.exports = {init: init, available: available, start: start, stop: stop,
  muted: function () { return !!session && session.muted; },
  keySeen: function () { return !!session && session.key; }, canSet: canSet, setVolume: setVolume};
