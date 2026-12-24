'use strict';

var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var bose = require('../server/lib/bose');
var auth = require('../server/lib/boseauth');
var login = require('../server/lib/boselogin');
var finder = require('../server/lib/bosefind');
var setup = require('../server/lib/bosesetup');

var dir = path.join(os.tmpdir(), 'bosesetup-' + process.pid);
var file = path.join(dir, 'bose.json');
fs.mkdirSync(dir);

function jwt(seconds) {
  return 'h.' + new Buffer(JSON.stringify({exp: Math.floor(Date.now() / 1000) + seconds})).toString('base64') + '.s';
}
var found = [], pending = false, loginError = null, volumeErrors = 0, changes = 0, exchanged = 0;
finder.find = function (host, done) { done(null, found); };
bose.fingerprint = function (host, done) { done(null, new Array(65).join('a')); };
bose.volume = function (bar, done) { done(volumeErrors-- > 0 ? 'unavailable' : null, {level: 5, muted: false}); };
bose.name = function (bar, done) { done(null, 'Living room'); };
login.begin = function () { pending = true; return 'https://myboseid.bose.com/x'; };
login.cancel = function () { pending = false; };
login.pending = function () { return pending; };
login.finish = function (text, done) {
  if (!pending) return done('expired');
  if (loginError === 'address') return done(loginError);
  pending = loginError === 'ENOTFOUND';
  done(loginError, loginError ? null : {id_token: 'secret-id', refresh_token: 'secret-refresh'});
};
auth.exchange = function (id, key, done) { exchanged++; done(null, {access_token: jwt(28800)}); };

var writable = true, sameHost = true;
function call(body, next) {
  setup.handle({method: body ? 'POST' : 'GET'}, {}, {
    writable: writable,
    hostAllowed: function () { return sameHost; },
    readJsonBody: function (req, res, cb) { cb(body); },
    send: function (res, status, text) {
      assert(!/secret|h\.ey/.test(text), 'no token leaves the TV');
      var reply = JSON.parse(text);
      reply.status = status;
      next(reply);
    }
  });
}

setup.init({file: file, retryMs: 1, changed: function () { changes++; }});
process.on('exit', function () {
  try { fs.unlinkSync(file); } catch (e) {}
  fs.rmdirSync(dir);
});

var steps = [
  [null, function (r) { assert(r.ok && !r.paired && !r.login); assert.strictEqual(setup.target(), null); }],
  [{action: 'connect', host: '8.8.8.8'}, function (r) { assert.strictEqual(r.reason, 'address'); }],
  [{action: 'connect', host: ''}, function (r) {
    assert.strictEqual(r.reason, 'notFound');
    found = [{host: '192.168.1.7', id: 'a'}, {host: '192.168.1.8', id: 'b'}];
  }],
  [{action: 'connect', host: ''}, function (r) {
    assert.strictEqual(r.reason, 'several');
    assert.deepEqual(r.list, ['192.168.1.7', '192.168.1.8']);
    found = [found[0]];
  }],
  [{action: 'finish', address: 'x'}, function (r) { assert.strictEqual(r.reason, 'expired'); }],
  [{action: 'connect', host: ''}, function (r) {
    assert(r.ok && /^https:\/\/myboseid/.test(r.login) && r.host === '192.168.1.7' && !r.paired);
    loginError = 'address';
  }],
  [{action: 'finish', address: 'x'}, function (r) { assert(r.reason === 'paste' && r.login); loginError = 'ENOTFOUND'; }],
  [{action: 'finish', address: 'x'}, function (r) {
    assert(r.reason === 'cloud' && r.login, 'the same address can be given again');
    loginError = null;
    volumeErrors = 3;
  }],
  [{action: 'finish', address: 'x'}, function (r) {
    assert(r.reason === 'speaker' && !r.login && !r.paired);
    assert(!fs.existsSync(file), 'nothing is kept for a soundbar that did not answer');
    volumeErrors = 1;
  }],
  [{action: 'connect', host: '192.168.1.7'}, function (r) { assert(r.login); }],
  [{action: 'finish', address: 'x'}, function (r) {
    assert(r.ok && r.paired && !r.login && !r.signedOut);
    assert.strictEqual(r.name, 'Living room');
    assert.strictEqual(changes, 1);
    assert.strictEqual(fs.statSync(file).mode & 511, 384, 'only the owner can read the tokens');
    assert.strictEqual(setup.target().id, 'a');
    assert.strictEqual(exchanged, 2, 'a token just issued is not renewed at once');
    writable = false;
  }],
  [{action: 'forget'}, function (r) { assert.strictEqual(r.status, 403); writable = true; sameHost = false; }],
  [{action: 'forget'}, function (r) { assert.strictEqual(r.status, 403); sameHost = true; }],
  [{action: 'other'}, function (r) { assert.strictEqual(r.status, 400); }],
  [{action: 'forget'}, function (r) {
    assert(r.ok && !r.paired && !fs.existsSync(file));
    assert.strictEqual(setup.target(), null);
    assert.strictEqual(changes, 2);
    console.log('test-bosesetup.js passed');
  }]
];
var ran = 0;
(function next() {
  if (ran === steps.length) return;
  var step = steps[ran++];
  call(step[0], function (reply) { step[1](reply); next(); });
})();
process.on('exit', function () { assert.strictEqual(ran, steps.length); });
