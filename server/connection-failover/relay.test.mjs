// SPDX-License-Identifier: GPL-3.0-or-later
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect, createServer } from 'node:net';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createConnectionRelay } from './relay.mjs';

const destination = 'model.example.com';
const allowedTarget = `${destination}:443`;
const local = '127.0.0.1';
const testOptions = { timeout: 5000 };

async function listen(t, server) {
  const sockets = new Set();
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  t.after(async () => {
    for (const socket of sockets) socket.destroy();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  });
  server.listen(0, local);
  await once(server, 'listening');
  return server.address().port;
}

async function httpProxy(t, { response, onConnect, onTunnel } = {}) {
  const targets = [];
  const bytesBeforeResponse = [];
  let connections = 0;
  const port = await listen(t, createServer(socket => {
    connections += 1;
    socket.on('error', () => socket.destroy());
    let request = '';
    let receivedConnect = false;
    socket.on('data', chunk => {
      if (receivedConnect) {
        if (response === undefined) bytesBeforeResponse.push(chunk.toString());
        else onTunnel?.(socket, chunk.toString());
        return;
      }
      request += chunk.toString();
      const boundary = request.indexOf('\r\n\r\n');
      if (boundary === -1) return;
      receivedConnect = true;
      targets.push(request.slice(0, boundary).split('\r\n')[0]);
      onConnect?.();
      const head = request.slice(boundary + 4);
      if (head) bytesBeforeResponse.push(head);
      if (response === undefined) return;
      if (!onTunnel) {
        socket.end(response);
        return;
      }
      socket.write(response);
      if (head) onTunnel(socket, head);
    });
  }));
  return { targets, bytesBeforeResponse, url: `http://${local}:${port}`, get connections() { return connections; } };
}

async function relay(t, routes, options = {}) {
  return listen(t, createConnectionRelay({ routes, destinations: [destination], ...options }));
}

async function exchange(t, port, request, afterWrite) {
  const client = connect({ host: local, port });
  t.after(() => client.destroy());
  let received = '';
  client.setEncoding('utf8');
  client.on('data', chunk => { received += chunk; });
  client.setTimeout(3500, () => client.destroy(new Error('Timed out waiting for local relay')));
  const ended = once(client, 'end');
  client.write(request);
  afterWrite?.(client);
  await ended;
  client.destroy();
  return received;
}

function tunnelRequest(target = allowedTarget, head = '') {
  return `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n${head}`;
}

const established = 'HTTP/1.1 200 Connection Established\r\n\r\n';

test('passes a successful HTTP CONNECT tunnel through, including early client bytes', testOptions, async t => {
  t.mock.method(Math, 'random', () => 0);
  let uploaded = '';
  const primary = await httpProxy(t, {
    response: established,
    onTunnel(socket, bytes) {
      uploaded += bytes;
      if (uploaded === 'hello from client') socket.end('hello from upstream');
    },
  });
  const standby = await httpProxy(t, { response: established });
  const port = await relay(t, [primary.url, standby.url]);

  const response = await exchange(t, port, tunnelRequest(allowedTarget, 'hello from client'));
  assert.match(response, /^HTTP\/1\.1 200\b/);
  assert.match(response, /\r\n\r\nhello from upstream$/);
  assert.equal(uploaded, 'hello from client');
  assert.deepEqual(primary.targets, [`CONNECT ${allowedTarget} HTTP/1.1`]);
  assert.deepEqual(primary.bytesBeforeResponse, []);
  assert.equal(standby.connections, 0);
});

test('uses standby when the primary times out before establishing the tunnel', testOptions, async t => {
  t.mock.method(Math, 'random', () => 0);
  const { promise: primaryStarted, resolve: onConnect } = Promise.withResolvers();
  const primary = await httpProxy(t, { onConnect });
  let uploaded = '';
  const standby = await httpProxy(t, {
    response: established,
    onTunnel(socket, bytes) {
      uploaded += bytes;
      if (uploaded === 'one tunnel request') socket.end('standby tunnel');
    },
  });
  const port = await relay(t, [primary.url, standby.url], { setupTimeoutMs: 150 });

  const response = await exchange(t, port, tunnelRequest(allowedTarget, 'one '), client => {
    void primaryStarted.then(() => client.write('tunnel request'));
  });
  assert.match(response, /^HTTP\/1\.1 200\b/);
  assert.match(response, /\r\n\r\nstandby tunnel$/);
  assert.deepEqual(primary.targets, [`CONNECT ${allowedTarget} HTTP/1.1`]);
  assert.deepEqual(standby.targets, primary.targets);
  assert.deepEqual(primary.bytesBeforeResponse, []);
  assert.deepEqual(standby.bytesBeforeResponse, []);
  assert.equal(uploaded, 'one tunnel request');
});

test('skips a primary route in cooldown on the next request for the same host', testOptions, async t => {
  t.mock.method(Math, 'random', () => 0);
  const primary = await httpProxy(t, { response: '' });
  const standby = await httpProxy(t, { response: established });
  const port = await relay(t, [primary.url, standby.url], { cooldownMs: 10000 });

  for (let request = 0; request < 2; request += 1) {
    const response = await exchange(t, port, tunnelRequest());
    assert.match(response, /^HTTP\/1\.1 200\b/);
  }

  assert.equal(primary.connections, 1);
  assert.equal(standby.connections, 2);
});

test('does not apply the handshake timeout to an established tunnel', testOptions, async t => {
  t.mock.method(Math, 'random', () => 0);
  let uploaded = '';
  const primary = await httpProxy(t, {
    response: established,
    onTunnel(socket, bytes) {
      uploaded += bytes;
      if (uploaded !== 'slow upstream reply') return;
      const reply = setTimeout(() => socket.end('upstream stayed connected'), 350);
      socket.once('close', () => clearTimeout(reply));
    },
  });
  const standby = await httpProxy(t, { response: established });
  const port = await relay(t, [primary.url, standby.url], { setupTimeoutMs: 200 });

  const response = await exchange(t, port, tunnelRequest(allowedTarget, 'slow upstream reply'));
  assert.match(response, /^HTTP\/1\.1 200\b/);
  assert.match(response, /\r\n\r\nupstream stayed connected$/);
  assert.equal(standby.connections, 0);
});

test('does not try another route after the client disconnects during a handshake', testOptions, async t => {
  t.mock.method(Math, 'random', () => 0);
  const { promise: primaryStarted, resolve: onConnect } = Promise.withResolvers();
  const primary = await httpProxy(t, { onConnect });
  const standby = await httpProxy(t, { response: established });
  const port = await relay(t, [primary.url, standby.url], { setupTimeoutMs: 200 });
  const client = connect({ host: local, port });
  t.after(() => client.destroy());
  client.write(tunnelRequest());
  await primaryStarted;
  client.destroy();
  await wait(350);

  assert.equal(standby.connections, 0);
});

test('returns 502 when both local proxies close before any CONNECT response', testOptions, async t => {
  const primary = await httpProxy(t, { response: '' });
  const standby = await httpProxy(t, { response: '' });
  const port = await relay(t, [primary.url, standby.url]);

  const response = await exchange(t, port, tunnelRequest());
  assert.match(response, /^HTTP\/1\.1 502\b/);
  assert.deepEqual(primary.targets, [`CONNECT ${allowedTarget} HTTP/1.1`]);
  assert.deepEqual(standby.targets, primary.targets);
});

test('randomly picks an initial route independently for each host and then reuses it', testOptions, async t => {
  let draw = 0.9;
  t.mock.method(Math, 'random', () => draw);
  const secondHost = 'backup-model.example.com';
  const first = await httpProxy(t, { response: established });
  const second = await httpProxy(t, { response: established });
  const port = await relay(t, [first.url, second.url], { destinations: [destination, secondHost] });

  assert.match(await exchange(t, port, tunnelRequest()), /^HTTP\/1\.1 200\b/);
  draw = 0;
  assert.match(await exchange(t, port, tunnelRequest(`${secondHost}:443`)), /^HTTP\/1\.1 200\b/);
  assert.match(await exchange(t, port, tunnelRequest()), /^HTTP\/1\.1 200\b/);

  assert.deepEqual(first.targets, [`CONNECT ${secondHost}:443 HTTP/1.1`]);
  assert.deepEqual(second.targets, Array(2).fill(`CONNECT ${allowedTarget} HTTP/1.1`));
});

test('randomly chooses eligible standby routes without retrying a failed route in the same request', testOptions, async t => {
  const draws = [0, 0.99, 0.99];
  t.mock.method(Math, 'random', () => draws.shift() ?? 0);
  const attempts = [];
  const failed = await httpProxy(t, { response: '', onConnect: () => attempts.push('initial') });
  const healthy = await httpProxy(t, { response: established, onConnect: () => attempts.push('healthy') });
  const middle = await httpProxy(t, { response: '', onConnect: () => attempts.push('middle') });
  const last = await httpProxy(t, { response: '', onConnect: () => attempts.push('last') });
  const port = await relay(t, [failed.url, healthy.url, middle.url, last.url], { cooldownMs: 0 });

  assert.match(await exchange(t, port, tunnelRequest()), /^HTTP\/1\.1 200\b/);
  assert.deepEqual(attempts, ['initial', 'last', 'middle', 'healthy']);
  assert.match(await exchange(t, port, tunnelRequest()), /^HTTP\/1\.1 200\b/);
  assert.deepEqual(attempts, ['initial', 'last', 'middle', 'healthy', 'healthy']);
});

test('returns an HTTP proxy 429 and retains the original route for the next request', testOptions, async t => {
  let draw = 0.9;
  t.mock.method(Math, 'random', () => draw);
  const selected = await httpProxy(t, {
    response: 'HTTP/1.1 429 Too Many Requests\r\nRetry-After: 30\r\nContent-Length: 0\r\n\r\n',
  });
  const standby = await httpProxy(t, { response: established });
  const port = await relay(t, [standby.url, selected.url]);

  for (const nextDraw of [0.9, 0]) {
    draw = nextDraw;
    const response = await exchange(t, port, tunnelRequest());
    assert.match(response, /^HTTP\/1\.1 429\b/);
    assert.match(response, /\r\nRetry-After: 30\r\n/i);
  }
  assert.deepEqual(selected.targets, Array(2).fill(`CONNECT ${allowedTarget} HTTP/1.1`));
  assert.equal(standby.connections, 0);
});

test('leaves provider responses untouched after CONNECT succeeds', testOptions, async t => {
  t.mock.method(Math, 'random', () => 0);
  const providerResponse = 'HTTP/1.1 429 Too Many Requests\r\nRetry-After: 22\r\nContent-Length: 4\r\n\r\nwait';
  let uploaded = '';
  const primary = await httpProxy(t, {
    response: established,
    onTunnel(socket, bytes) {
      uploaded += bytes;
      if (uploaded === 'fake encrypted HTTPS request') socket.end(providerResponse);
    },
  });
  const standby = await httpProxy(t, { response: established });
  const port = await relay(t, [primary.url, standby.url]);

  const response = await exchange(t, port, tunnelRequest(allowedTarget, 'fake encrypted HTTPS request'));
  assert.match(response, /^HTTP\/1\.1 200\b/);
  assert.equal(response.slice(response.indexOf('\r\n\r\n') + 4), providerResponse);
  assert.equal(standby.connections, 0);
});

test('never switches routes when an established tunnel closes before returning data', testOptions, async t => {
  t.mock.method(Math, 'random', () => 0);
  const primary = await httpProxy(t, { response: established });
  const standby = await httpProxy(t, { response: established });
  const port = await relay(t, [primary.url, standby.url]);

  const response = await exchange(t, port, tunnelRequest());
  assert.match(response, /^HTTP\/1\.1 200\b/);
  assert.equal(response.slice(response.indexOf('\r\n\r\n') + 4), '');
  assert.equal(standby.connections, 0);
});

test('does not contact a proxy for unlisted hosts, non-443 ports, or plain HTTP', testOptions, async t => {
  const proxy = await httpProxy(t, { response: established });
  const port = await relay(t, [proxy.url]);
  const requests = [
    tunnelRequest('not-model.example.com:443'),
    tunnelRequest(`${destination}.unauthorized.example:443`),
    tunnelRequest(`${destination}:8443`),
    tunnelRequest('127.0.0.1:443'),
    'GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n',
  ];

  for (const request of requests) {
    const response = await exchange(t, port, request);
    assert.match(response, /^HTTP\/1\.1 4\d\d\b/);
  }
  assert.equal(proxy.connections, 0);
});

test('rejects non-local routes and destinations outside the exact DNS allowlist contract', () => {
  const localRoute = `http://${local}:8080`;
  for (const route of ['http://proxy.example.com:8080', 'https://127.0.0.1:8080', 'http://0.0.0.0:8080']) {
    assert.throws(() => createConnectionRelay({ routes: [route], destinations: [destination] }));
  }
  for (const host of ['127.0.0.1', 'localhost', '*.example.com']) {
    assert.throws(() => createConnectionRelay({ routes: [localRoute], destinations: [host] }));
  }
});

test('negotiates an unauthenticated SOCKS5 tunnel using the original destination hostname', testOptions, async t => {
  const greeting = [];
  const socksRequests = [];
  const expectedHost = Buffer.from(destination);
  const boundAddress = Buffer.from('proxy.example.com');
  const probe = Buffer.from('socks probe');
  const proxyPort = await listen(t, createServer(socket => {
    socket.on('error', () => socket.destroy());
    let buffer = Buffer.alloc(0);
    let phase = 'greeting';
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      if (phase === 'greeting' && buffer.length >= 3) {
        greeting.push(...buffer.subarray(0, 3));
        buffer = buffer.subarray(3);
        phase = 'request';
        socket.write(Buffer.from([5, 0]));
      }
      if (phase === 'request' && buffer.length >= 7 + expectedHost.length) {
        const frameLength = 7 + expectedHost.length;
        socksRequests.push(buffer.subarray(0, frameLength));
        buffer = buffer.subarray(frameLength);
        phase = 'tunnel';
        socket.write(Buffer.from([5, 0, 0, 3, boundAddress.length]));
        const remainder = setTimeout(() => {
          socket.write(Buffer.concat([boundAddress, Buffer.from([1, 187])]));
        }, 20);
        socket.once('close', () => clearTimeout(remainder));
      }
      if (phase === 'tunnel' && buffer.equals(probe)) socket.end('SOCKS payload');
    });
  }));
  const port = await relay(t, [`socks5://${local}:${proxyPort}`]);

  const response = await exchange(t, port, tunnelRequest(allowedTarget, probe.toString()));
  assert.match(response, /^HTTP\/1\.1 200\b/);
  assert.match(response, /\r\n\r\nSOCKS payload$/);
  assert.deepEqual(greeting, [5, 1, 0]);
  assert.deepEqual(socksRequests, [
    Buffer.concat([Buffer.from([5, 1, 0, 3, expectedHost.length]), expectedHost, Buffer.from([1, 187])]),
  ]);
});

test('accepts more than four local routes, 128 destinations and long timing preferences', testOptions, async t => {
  const routes = Array.from({length: 6}, (_, i) => 'http://127.0.0.1:' + (17500 + i));
  const destinations = Array.from({length: 132}, (_, i) => 'model' + i + '.example.com');
  const server = createConnectionRelay({ routes, destinations, cooldownMs: 600000, setupTimeoutMs: 100000 });
  assert.equal(server.maxConnections, undefined);
  assert.throws(() => createConnectionRelay({ routes, destinations: [...destinations, '127.0.0.1'] }));
  assert.throws(() => createConnectionRelay({ routes: [...routes, routes[0]], destinations }));
  const last = await httpProxy(t, {response: established});
  const port = await relay(t, [last.url], {destinations});
  const reply = await exchange(t, port, tunnelRequest(destinations.at(-1) + ':443'));
  assert.equal(reply, established);
  assert.deepEqual(last.targets, ['CONNECT ' + destinations.at(-1) + ':443 HTTP/1.1']);
});

test('the last available handshake is not dropped at the route-switch delay and large early bytes arrive exactly once', testOptions, async t => {
  const payload = 'a'.repeat(512 * 1024) + 'end-of-message';
  let received = '', before = 0, sent = false;
  const proxy = await listen(t, createServer(socket => {
    socket.on('error', () => socket.destroy());
    let setup = '';
    socket.on('data', chunk => {
      if (!sent) {
        setup += chunk.toString();
        const at = setup.indexOf('\r\n\r\n');
        if (at === -1) return;
        before = setup.length - at - 4;
        if (!before) setTimeout(() => {sent = true; socket.write(established);}, 240);
        return;
      }
      received += chunk.toString();
      if (received.length >= payload.length) socket.end('ok');
    });
  }));
  const port = await relay(t, ['http://127.0.0.1:' + proxy], {setupTimeoutMs: 40});
  const reply = await exchange(t, port, tunnelRequest(allowedTarget, payload));
  assert.equal(before, 0);
  assert.equal(reply, established + 'ok');
  assert.equal(received.length, payload.length);
  assert.equal(received, payload);
});

test('concurrent local clients all receive their own tunnel after the first 64', testOptions, async t => {
  const total = 70;
  const upstream = new Map();
  const proxy = await listen(t, createServer(socket => {
    socket.on('error', () => socket.destroy());
    socket.once('data', chunk => {
      upstream.set(socket, chunk.toString().split(' ')[1]);
      if (upstream.size === total) {
        for (const [peer, target] of upstream) peer.end(established + target);
      }
    });
  }));
  const destinations = Array.from({length: total}, (_, i) => 'node' + i + '.example.com');
  const port = await relay(t, ['http://127.0.0.1:' + proxy], {destinations});
  const replies = await Promise.all(destinations.map(name => exchange(t, port, tunnelRequest(name + ':443'))));
  assert.deepEqual(replies, destinations.map(name => established + name + ':443'));
});
