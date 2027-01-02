// HTTP/2 + brotli in front of the local server, standing in for the edge, so a
// cold load multiplexes its requests and sends compressed bytes as production does.
import http2 from 'node:http2'; import http from 'node:http'; import fs from 'node:fs'; import zlib from 'node:zlib';
const agent = new http.Agent({ keepAlive: true, maxSockets: 64 });
http2.createSecureServer({ key: fs.readFileSync(process.env.PERF_DIR + '/h2.key'), cert: fs.readFileSync(process.env.PERF_DIR + '/h2.crt'), allowHTTP1: true }, (req, res) => {
  const headers = { ...req.headers, host: 'localhost:3100' }; for (const k of Object.keys(headers)) if (k.startsWith(':')) delete headers[k];
  delete headers['accept-encoding']; headers['x-forwarded-proto'] = 'https';
  const up = http.request({ host: '127.0.0.1', port: 3100, path: req.url, method: req.method, headers, agent }, (r) => {
    const h = { ...r.headers }; for (const k of ['connection', 'keep-alive', 'transfer-encoding']) delete h[k];
    if (h['set-cookie']) h['set-cookie'] = [].concat(h['set-cookie']);
    const type = String(h['content-type'] || '');
    if (/javascript|css|json|html|svg|text\//.test(type) && r.statusCode === 200) { delete h['content-length']; h['content-encoding'] = 'br'; res.writeHead(r.statusCode, h); r.pipe(zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } })).pipe(res); }
    else { res.writeHead(r.statusCode, h); r.pipe(res); }
  });
  up.on('error', () => { res.statusCode = 502; res.end(); }); req.pipe(up);
}).listen(3443, () => console.log('h2 proxy on https://localhost:3443'));
