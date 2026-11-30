// Screenshot the three live demos for portfolio covers.
// Stock Playwright headless shell + a local TCP proxy relay (adapted from
// render_audit.mjs startProxyAuthRelay) that adds the egress-proxy auth.
// Chromium talks plain HTTP/CONNECT to the relay on 127.0.0.1; the relay
// forwards to the authenticated egress proxy.
import { chromium } from '/opt/muse/assets/spaces/ts-runtime/dist/node_modules/playwright/index.mjs';
import { createServer } from 'node:http';
import { connect as netConnect } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { isIP } from 'node:net';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

const shots = [
  {
    url: 'https://adrian-kk.github.io/neuroblocks/', out: 'cover-neuroblocks.png',
    setup: async (page) => {
      await page.getByText('XOR small network').first().click();
      await page.locator('#start-btn').click();
      await page.waitForTimeout(9000);
    },
  },
  { url: 'https://adrian-kk.github.io/glassbox402/', out: 'cover-glassbox402.png' },
  { url: 'https://adrian-kk.github.io/wattwhere/', out: 'cover-wattwhere.png' },
];

async function startRelay(upstreamProxyUrl, username, token) {
  const upstream = new URL(upstreamProxyUrl);
  const upstreamIsHttps = upstream.protocol === 'https:';
  const upstreamHost = upstream.hostname.replace(/^\[/, '').replace(/\]$/, '');
  const upstreamPort = upstream.port.length > 0 ? Number(upstream.port) : upstreamIsHttps ? 443 : 80;
  const upstreamRequest = upstreamIsHttps ? httpsRequest : httpRequest;
  const credential = username !== undefined && token !== undefined
    ? 'Basic ' + Buffer.from(`${username}:${token}`).toString('base64')
    : null;

  const server = createServer((clientReq, clientRes) => {
    const upstreamReq = upstreamRequest(
      {
        host: upstreamHost,
        port: upstreamPort,
        method: clientReq.method,
        path: clientReq.url,
        headers: credential === null ? clientReq.headers : { ...clientReq.headers, 'proxy-authorization': credential },
      },
      (upstreamRes) => {
        clientRes.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
        upstreamRes.pipe(clientRes);
      },
    );
    upstreamReq.on('error', () => { try { clientRes.writeHead(502); clientRes.end(); } catch { /* closed */ } });
    clientReq.pipe(upstreamReq);
  });

  const sockets = new Set();
  server.on('connect', (req, clientSocket, head) => {
    const target = req.url ?? '';
    const connectRequest =
      `CONNECT ${target} HTTP/1.1\r\n` +
      `Host: ${target}\r\n` +
      (credential === null ? '' : `Proxy-Authorization: ${credential}\r\n`) +
      `\r\n`;
    const upstreamSocket = upstreamIsHttps
      ? tlsConnect({ host: upstreamHost, port: upstreamPort, servername: isIP(upstreamHost) ? undefined : upstreamHost })
      : netConnect(upstreamPort, upstreamHost);
    upstreamSocket.once(upstreamIsHttps ? 'secureConnect' : 'connect', () => {
      upstreamSocket.write(connectRequest);
    });
    sockets.add(clientSocket);
    sockets.add(upstreamSocket);
    const teardown = () => {
      sockets.delete(clientSocket);
      sockets.delete(upstreamSocket);
      clientSocket.destroy();
      upstreamSocket.destroy();
    };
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
    upstreamSocket.on('error', () => {
      if (!established) {
        try { clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); } catch { /* closed */ }
      }
      teardown();
    });
  });

  const port = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve(server.address().port);
    });
  });
  return {
    server: `http://127.0.0.1:${port}`,
    close: () => new Promise((res) => {
      for (const socket of [...sockets]) socket.destroy();
      sockets.clear();
      server.close(() => res());
    }),
  };
}

const proxyUrl = new URL(process.env.HTTPS_PROXY || process.env.https_proxy);
const relay = await startRelay(
  process.env.HTTPS_PROXY || process.env.https_proxy,
  decodeURIComponent(proxyUrl.username),
  decodeURIComponent(proxyUrl.password),
);
console.log('relay up:', relay.server);

const browser = await chromium.launch({
  executablePath: '/home/hatch/workspace/tools/ms-playwright/chromium_headless_shell-1193/chrome-linux/headless_shell',
  headless: true,
  args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  proxy: { server: relay.server },
});
const context = await browser.newContext({
  viewport: { width: 1200, height: 900 },
  ignoreHTTPSErrors: true,
});
const page = await context.newPage();
for (const s of shots) {
  await page.goto(s.url, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(4000);
  if (s.setup) await s.setup(page);
  await page.screenshot({ path: s.out });
  console.log('saved', s.out);
}
await browser.close();
await relay.close();
console.log('DONE');
