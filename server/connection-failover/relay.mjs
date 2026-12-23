// Copyright (C) 2026 SheepSheepLab
// SPDX-License-Identifier: GPL-3.0-or-later

import { readFile } from 'node:fs/promises';
import { createServer, request, STATUS_CODES } from 'node:http';
import { connect, isIP } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const LOOPBACK = '127.0.0.1';
const transportErrors = new Set(['ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH']);
const connectGatewayErrors = new Set([502, 503, 504]);

function hostname(value) {
    if (typeof value !== 'string' || value.length > 253 || isIP(value)) return;
    const name = value.toLowerCase();
    const labels = name.split('.');
    if (labels.length < 2 || !/^[a-z]/.test(labels.at(-1)) ||
        labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
        /\.(?:localhost|local|internal|home\.arpa)$/.test(name)) return;
    return name;
}

function parseRoute(value) {
    if (typeof value !== 'string' || !/^(?:http|socks5):\/\/127\.0\.0\.1:[0-9]{1,5}\/?$/.test(value)) {
        throw new Error('Each route must be a local HTTP or SOCKS5 proxy with an explicit port.');
    }
    const url = new URL(value);
    const port = Number(url.port || (url.protocol === 'http:' ? 80 : 0));
    if (!port) throw new Error('Proxy port must be between 1 and 65535.');
    return { protocol: url.protocol, port };
}

function integer(value, min, max, name) {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new Error(`${name} must be an integer from ${min} to ${max}.`);
    }
    return value;
}

function httpTunnel(route, authority, signal) {
    return new Promise((resolveTunnel, reject) => {
        const connectRequest = request({
            host: LOOPBACK, port: route.port, method: 'CONNECT', path: authority,
            headers: { Host: authority }, agent: false,
        });
        const abort = () => connectRequest.destroy(signal.reason);
        const cleanup = () => signal.removeEventListener('abort', abort);
        connectRequest.once('error', error => {
            cleanup();
            reject(error);
        });
        connectRequest.once('connect', (response, socket, head) => {
            cleanup();
            if (response.statusCode === 200) {
                resolveTunnel({ socket, head });
                return;
            }
            socket.destroy();
            resolveTunnel({ status: response.statusCode, retryAfter: response.headers['retry-after'] });
        });
        signal.addEventListener('abort', abort, { once: true });
        connectRequest.end();
        if (signal.aborted) abort();
    });
}

function readBytes(socket, length, signal) {
    return new Promise((resolveBytes, reject) => {
        const cleanup = () => {
            socket.off('readable', receive);
            socket.off('error', fail);
            socket.off('end', closed);
            socket.off('close', closed);
            signal.removeEventListener('abort', aborted);
        };
        const fail = error => { cleanup(); reject(error); };
        const closed = () => fail(Object.assign(new Error('Proxy closed the tunnel handshake.'), { code: 'ECONNRESET' }));
        const aborted = () => fail(signal.reason);
        const receive = () => {
            if (socket.readableLength < length) return;
            const bytes = socket.read(length);
            if (bytes) {
                cleanup();
                resolveBytes(bytes);
            }
        };
        if (signal.aborted) return aborted();
        if (socket.destroyed || socket.readableEnded) return closed();
        socket.on('readable', receive);
        socket.once('error', fail);
        socket.once('end', closed);
        socket.once('close', closed);
        signal.addEventListener('abort', aborted, { once: true });
        receive();
    });
}

async function socksTunnel(route, host, signal) {
    const socket = connect({ host: LOOPBACK, port: route.port });
    // The handshake reader listens for errors during each frame. Keep the
    // socket safe during the handoff between frames and before piping starts.
    socket.on('error', () => {});
    let established = false;
    try {
        socket.write(Buffer.from([5, 1, 0]));
        const greeting = await readBytes(socket, 2, signal);
        if (greeting[0] !== 5 || greeting[1] !== 0) return { status: 502 };
        const address = Buffer.from(host, 'ascii');
        socket.write(Buffer.concat([Buffer.from([5, 1, 0, 3, address.length]), address, Buffer.from([1, 187])]));
        const reply = await readBytes(socket, 4, signal);
        if (reply[0] !== 5 || reply[2] !== 0) return { status: 502 };
        // SOCKS5 REP 03–06 means network/host unreachable, refused, or TTL expired.
        if (reply[1] >= 3 && reply[1] <= 6) return { status: 502, transportFailure: true };
        if (reply[1] !== 0) return { status: reply[1] === 2 ? 403 : 502 };
        const length = reply[3] === 1 ? 4 : reply[3] === 4 ? 16 :
            reply[3] === 3 ? (await readBytes(socket, 1, signal))[0] : 0;
        if (!length) return { status: 502 };
        await readBytes(socket, length + 2, signal);
        established = true;
        return { socket };
    } finally {
        if (!established) socket.destroy();
    }
}

function respond(socket, status, retryAfter) {
    if (socket.destroyed) return;
    const delay = typeof retryAfter === 'string' &&
        (/^\d+$/.test(retryAfter) || /^[\w ,:]+ GMT$/.test(retryAfter)) ? retryAfter : '';
    socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status] || 'Error'}\r\n` +
        (delay ? `Retry-After: ${delay}\r\n` : '') + 'Content-Length: 0\r\nConnection: close\r\n\r\n');
}

function switchTimer(ms) {
    const timer = new AbortController();
    let token;
    function schedule(left) {
        // A longer Node timer would otherwise be coerced to one millisecond.
        const part = Math.min(left, 0x7fffffff);
        token = setTimeout(() => left > part ? schedule(left - part) : timer.abort(), part);
        token.unref();
    }
    schedule(ms);
    return { signal: timer.signal, clear: () => clearTimeout(token) };
}

export function createConnectionRelay({ routes, destinations, setupTimeoutMs = 4000, cooldownMs = 15000 } = {}) {
    if (!Array.isArray(routes) || !routes.length) throw new Error('Configure at least one route.');
    if (!Array.isArray(destinations) || !destinations.length || !destinations.every(hostname)) {
        throw new Error('Configure exact public HTTPS hostnames in destinations.');
    }
    const allow = new Set(destinations.map(hostname));
    const pool = routes.map(parseRoute);
    if (new Set(pool.map(route => route.port)).size !== pool.length) throw new Error('Proxy ports must be distinct.');
    integer(setupTimeoutMs, 1, Number.MAX_SAFE_INTEGER, 'setupTimeoutMs');
    integer(cooldownMs, 0, Number.MAX_SAFE_INTEGER, 'cooldownMs');
    const routing = new Map();

    const server = createServer((_request, response) => {
        response.writeHead(405, { Allow: 'CONNECT', Connection: 'close' }).end();
    });
    server.on('connect', (incoming, client, head) => {
        client.on('error', () => client.destroy());
        client.pause();
        const authority = /^([^:]+):443$/.exec(incoming.url ?? '');
        const host = hostname(authority?.[1]);
        if (client.remoteAddress !== LOOPBACK || !allow.has(host)) return respond(client, 403);
        const localPort = server.address()?.port;
        if (pool.some(route => route.port === localPort)) return respond(client, 502);

        const canceled = new AbortController();
        const stop = () => canceled.abort();
        const early = head.length ? [head] : [];
        let earlyLength = head.length;
        const buffer = chunk => {
            earlyLength += chunk.length;
            early.push(chunk);
            // Let TCP backpressure hold the rest until a route is selected.
            // On success pipe() resumes exactly where this paused.
            if (earlyLength >= client.readableHighWaterMark) client.pause();
        };
        const cleanup = () => {
            client.off('close', stop);
            client.off('end', stop);
            client.off('data', buffer);
        };
        client.once('close', stop);
        client.once('end', stop);
        // Keep reading so a caller's FIN cancels setup, but don't give any
        // client application bytes to a route until its tunnel is established.
        client.on('data', buffer);
        client.resume();
        async function open() {
            const state = routing.get(host) ?? { selectedPort: undefined, failedAt: new Map() };
            routing.set(host, state);
            const attempted = new Set();
            while (attempted.size < pool.length) {
                if (canceled.signal.aborted) return;
                const now = Date.now();
                const available = pool.filter(route => !attempted.has(route.port) &&
                    now - (state.failedAt.get(route.port) ?? -Infinity) >= cooldownMs);
                if (!available.length) {
                    if (attempted.size) break;
                    const seconds = Math.max(1, Math.ceil((cooldownMs - (now - Math.min(...state.failedAt.values()))) / 1000));
                    return respond(client, 502, String(seconds));
                }
                // Keep the working route across requests. Randomize only when
                // starting without a route or recovering from a handshake failure.
                const selected = available.find(route => route.port === state.selectedPort);
                const route = selected ?? available[Math.floor(Math.random() * available.length)];
                state.selectedPort = route.port;
                attempted.add(route.port);
                // This is a route selection delay, never a deadline for the last
                // viable connection or for any established tunnel.
                const fallback = available.length > 1 ? switchTimer(setupTimeoutMs) : undefined;
                const signal = fallback ? AbortSignal.any([canceled.signal, fallback.signal]) : canceled.signal;
                let tunnel;
                try {
                    tunnel = route.protocol === 'http:' ? await httpTunnel(route, `${host}:443`, signal) :
                        await socksTunnel(route, host, signal);
                } catch (error) {
                    if (canceled.signal.aborted) return;
                    if (!fallback?.signal.aborted && !transportErrors.has(error?.code)) return respond(client, 502);
                    tunnel = { transportFailure: true };
                } finally {
                    fallback?.clear();
                }
                if (tunnel.socket) {
                    const proxySocket = tunnel.socket;
                    proxySocket.on('error', () => client.destroy());
                    if (client.destroyed || canceled.signal.aborted) return proxySocket.destroy();
                    client.pause();
                    cleanup();
                    client.once('close', () => proxySocket.destroy());
                    proxySocket.once('close', () => client.end());
                    client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
                    if (tunnel.head?.length) client.write(tunnel.head);
                    for (const chunk of early) proxySocket.write(chunk);
                    client.pipe(proxySocket).pipe(client);
                    return;
                }
                if (!tunnel.transportFailure && !(route.protocol === 'http:' && connectGatewayErrors.has(tunnel.status))) {
                    const status = tunnel.status >= 400 && tunnel.status <= 599 ? tunnel.status : 502;
                    return respond(client, status, tunnel.retryAfter);
                }
                state.failedAt.set(route.port, Date.now());
                if (state.selectedPort === route.port) state.selectedPort = undefined;
            }
            respond(client, 502);
        }
        void open().catch(() => respond(client, 502)).finally(cleanup);
    });
    return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        if (!process.argv[2]) throw new Error('Usage: node relay.mjs <config.json>');
        const options = JSON.parse(await readFile(process.argv[2], 'utf8'));
        const port = integer(options.port ?? 17890, 1, 65535, 'port');
        if (options.routes?.some(route => parseRoute(route).port === port)) {
            throw new Error('The relay cannot use its own listening port as a route.');
        }
        const server = createConnectionRelay(options);
        server.on('error', error => {
            console.error(`Connection relay could not bind the local port (${error.code ?? 'unknown'}).`);
            process.exitCode = 1;
        });
        server.listen(port, LOOPBACK, () => console.log(`Connection relay listening on http://${LOOPBACK}:${port}`));
    } catch (error) {
        console.error(error instanceof SyntaxError ? 'Invalid relay configuration JSON.' : error.message);
        process.exitCode = 1;
    }
}
