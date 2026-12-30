// A local proxy that cuts every connection once a set number of megabytes has passed through it, then exits.
//   node scripts/capped-proxy.mjs <MB> <allowed host suffix> [port]
// It is the hard limit for refreshing the Overture list: a query that goes through it can't download more.
import http from "node:http";
import net from "node:net";

const [, , megabytes, suffix, port = "8899"] = process.argv;
const cap = Number(megabytes) * 1e6;
if (!(cap > 0) || !suffix) throw new Error("Usage: node scripts/capped-proxy.mjs <MB> <allowed host suffix> [port]");
let received = 0;
const open = new Set();
const stop = () => {
  open.forEach((socket) => socket.destroy());
  console.error(`Stopped at the cap: ${(received / 1e6).toFixed(1)} MB received.`);
  process.exit(3);
};

const server = http.createServer((request, response) => response.writeHead(403).end());
server.on("connect", (request, client) => {
  const [host, target = "443"] = request.url.split(":");
  client.on("error", () => client.destroy());
  if (host !== suffix && !host.endsWith(`.${suffix}`)) return client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  const upstream = net.connect(Number(target), host, () => {
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    client.pipe(upstream);
  });
  [client, upstream].forEach((socket) => { open.add(socket); socket.on("close", () => open.delete(socket)); });
  upstream.on("data", (chunk) => {
    received += chunk.length;
    if (received > cap) stop();
    if (!client.write(chunk)) { upstream.pause(); client.once("drain", () => upstream.resume()); }
  });
  upstream.on("end", () => client.end());
  upstream.on("error", () => client.destroy());
  client.on("close", () => upstream.destroy());
  return undefined;
});
server.listen(Number(port), "127.0.0.1", () => console.log(`Listening on 127.0.0.1:${port}, cap ${megabytes} MB, ${suffix} only`));
process.on("SIGINT", () => { console.log(`${(received / 1e6).toFixed(1)} MB received.`); process.exit(0); });
