// Standalone relay test: start the relay, print its address, keep it alive
// for 60s so curl can be run against it from another shell.
import { createServer, connect as netConnect } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { isIP } from 'node:net';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

const upstreamProxyUrl = process.env.HTTPS_PROXY || process.env.https_proxy;
const proxyUrl = new URL(upstreamProxyUrl);
const username = decodeURIComponent(proxyUrl.username);
const token = decodeURIComponent(proxyUrl.password);

const upstream = new URL(upstreamProxyUrl);
const upstreamIsHttps = upstream.protocol === 'https:';
const upstreamHost = upstream.hostname.replace(/^\[/, '').replace(/\]$/, '');
const upstreamPort = upstream.port.length > 0 ? Number(upstream.port) : upstreamIsHttps ? 443 : 80;
const upstreamRequest = upstreamIsHttps ? httpsRequest : httpRequest;
const credential = 'Basic ' + Buffer.from(`${username}:${token}`).toString('base64');

const server = createServer((clientReq, clientRes) => {
  console.log('[relay] HTTP', clientReq.method, clientReq.url);
  const upstreamReq = upstreamRequest(
    { host: upstreamHost, port: upstreamPort, method: clientReq.method, path: clientReq.url,
      headers: { ...clientReq.headers, 'proxy-authorization': credential } },
    (upstreamRes) => {
      console.log('[relay] upstream HTTP status', upstreamRes.statusCode);
      clientRes.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
      upstreamRes.pipe(clientRes);
    },
  );
  upstreamReq.on('error', (e) => { console.log('[relay] upstream req error', e.message); try { clientRes.writeHead(502); clientRes.end(); } catch {} });
  clientReq.pipe(upstreamReq);
});

server.on('connect', (req, clientSocket, head) => {
  const target = req.url ?? '';
  console.log('[relay] CONNECT', target);
  const connectRequest = `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\nProxy-Authorization: ${credential}\r\n\r\n`;
  const upstreamSocket = upstreamIsHttps
    ? tlsConnect({ host: upstreamHost, port: upstreamPort, servername: isIP(upstreamHost) ? undefined : upstreamHost })
    : netConnect(upstreamPort, upstreamHost);
  upstreamSocket.once(upstreamIsHttps ? 'secureConnect' : 'connect', () => {
    console.log('[relay] upstream socket connected, sending CONNECT');
    upstreamSocket.write(connectRequest);
  });
  const teardown = () => { clientSocket.destroy(); upstreamSocket.destroy(); };
  clientSocket.on('error', teardown);
  clientSocket.on('close', teardown);
  upstreamSocket.on('close', teardown);
  clientSocket.pause();
  let established = false;
  let buffer = Buffer.alloc(0);
  const onData = (chunk) => {
    if (established) return;
    buffer = Buffer.concat([buffer, chunk]);
    if (buffer.indexOf('\r\n\r\n') === -1) return;
    established = true;
    upstreamSocket.removeListener('data', onData);
    const statusLine = buffer.subarray(0, buffer.indexOf('\r\n')).toString('latin1');
    console.log('[relay] upstream CONNECT status:', statusLine);
    clientSocket.write(buffer);
    if (statusLine.split(/\s+/)[1] === '200') {
      if (head.length > 0) upstreamSocket.write(head);
      clientSocket.pipe(upstreamSocket);
      upstreamSocket.pipe(clientSocket);
    } else {
      clientSocket.end();
      upstreamSocket.end();
    }
  };
  upstreamSocket.on('data', onData);
  upstreamSocket.on('error', (err) => {
    console.log('[relay] upstream socket error', err.message);
    if (!established) { try { clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); } catch {} }
    teardown();
  });
});

server.listen(0, '127.0.0.1', () => {
  const { port } = server.address();
  console.log(`RELAY_PORT=${port}`);
  console.log('listening, will stay up 60s');
  setTimeout(() => { console.log('done'); process.exit(0); }, 60000);
});
