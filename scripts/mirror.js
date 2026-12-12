// Serves the live site on localhost by passing every request through to it: the same server, database and accounts,
// reached at http://localhost:<port>. Nothing runs locally but the pass-through.
//   npm run mirror                 (port 3001, or PORT=3000 npm run mirror)
//   MIRROR_TARGET=https://… npm run mirror
// The game socket (/ws) is tunnelled too. The live site's cookies are made to fit plain http on localhost (no
// Secure, no Domain, SameSite=None becomes Lax), redirects back to the live host are pointed here, and headers that
// only make sense on https are dropped.
import http from 'node:http';
import https from 'node:https';

const target = new URL(process.env.MIRROR_TARGET || 'https://combatntics.onrender.com');
const port = Number(process.argv[2] || process.env.PORT || 3001);
const client = target.protocol === 'https:' ? https : http;
const agent = new client.Agent({ keepAlive: true });

// Headers a proxy must not forward (RFC 9110 §7.6.1), plus ones that would name localhost to the live server.
const HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'host']);

const local = (req) => `http://${req.headers.host || `localhost:${port}`}`;

// A URL on localhost becomes the same URL on the live site, and the other way round.
const swap = (value, from, to) => (typeof value === 'string' && value.startsWith(from) ? to + value.slice(from.length) : value);

function cookieForLocalhost(line) {
  return line
    .split(/;\s*/)
    .filter((part) => !/^(secure|domain=.*|partitioned)$/i.test(part))
    .map((part) => (/^samesite=none$/i.test(part) ? 'SameSite=Lax' : part))
    .join('; ');
}

function csp(value) {
  return value.split(';').map((d) => d.trim()).filter((d) => d && !/^(upgrade-insecure-requests|block-all-mixed-content)\b/i.test(d)).join('; ');
}

// The request's headers as the live site should see them.
function outgoing(req) {
  const here = local(req), headers = {};
  for (const [name, value] of Object.entries(req.headers)) if (!HOP.has(name)) headers[name] = value;
  headers.host = target.host;
  if (headers.origin) headers.origin = swap(headers.origin, here, target.origin);
  if (headers.referer) headers.referer = swap(headers.referer, here, target.origin);
  return headers;
}

const options = (req, headers, extra = {}) => ({
  protocol: target.protocol, hostname: target.hostname, port: target.port || undefined, method: req.method, path: req.url, headers, ...extra,
});

const server = http.createServer((req, res) => {
  const here = local(req);
  const upstream = client.request(options(req, outgoing(req), { agent }), (up) => {
    const out = {};
    for (const [name, value] of Object.entries(up.headers)) {
      if (HOP.has(name) || name === 'strict-transport-security' || name === 'alt-svc') continue;
      if (name === 'set-cookie') out[name] = value.map(cookieForLocalhost);
      else if (name === 'location') out[name] = swap(value, target.origin, here);
      else if (name === 'content-security-policy') out[name] = csp(value);
      else out[name] = value;
    }
    res.writeHead(up.statusCode, up.statusMessage, out);
    res.flushHeaders();
    up.pipe(res);
  });
  upstream.on('error', (e) => {
    if (res.headersSent) return res.destroy();
    res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }).end(`Could not reach ${target.origin}: ${e.message}\n`);
  });
  // A closed tab ends its request upstream too, so held-open streams don't pile up.
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
});

// WebSockets: make the same upgrade request upstream, hand its answer back, then join the two sockets.
server.on('upgrade', (req, socket, head) => {
  const headers = { ...outgoing(req), connection: 'Upgrade', upgrade: req.headers.upgrade };
  const upstream = client.request(options(req, headers, { agent: false }));
  const fail = () => { socket.destroy(); upstream.destroy(); };
  upstream.on('upgrade', (up, upSocket, upHead) => {
    const lines = [`HTTP/1.1 ${up.statusCode} ${up.statusMessage}`];
    for (let i = 0; i < up.rawHeaders.length; i += 2) lines.push(`${up.rawHeaders[i]}: ${up.rawHeaders[i + 1]}`);
    socket.write(lines.join('\r\n') + '\r\n\r\n');
    if (upHead.length) socket.write(upHead);
    if (head.length) upSocket.write(head);
    socket.setNoDelay(true); upSocket.setNoDelay(true);
    upSocket.pipe(socket); socket.pipe(upSocket);
    upSocket.on('error', fail); upSocket.on('close', () => socket.destroy());
    socket.on('close', () => upSocket.destroy());
  });
  // The live site said no (not an upgrade): pass its status on and close.
  upstream.on('response', (up) => { socket.end(`HTTP/1.1 ${up.statusCode} ${up.statusMessage}\r\nconnection: close\r\n\r\n`); up.resume(); });
  upstream.on('error', fail);
  socket.on('error', fail);
  upstream.end();
});

server.listen(port, () => console.log(`${target.origin} → http://localhost:${port}`));
