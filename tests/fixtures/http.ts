import { once } from "node:events";
import { createServer } from "node:http";

export async function startHttpFixture() {
  const requests: string[] = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    requests.push(`${req.method} ${url.pathname}`);

    if (url.pathname === "/missing") {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ code: "not-found" }));
      return;
    }
    if (url.pathname === "/text-error") {
      res.writeHead(503, { "Content-Type": "text/plain" });
      res.end("Unavailable fixture");
      return;
    }
    if (url.pathname === "/text") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("Fixture text");
      return;
    }
    if (url.pathname === "/bytes") {
      res.writeHead(200, { "Content-Type": "application/octet-stream" });
      res.end(Buffer.from([0, 42, 255]));
      return;
    }

    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      const contentType = req.headers["content-type"] ?? "";
      let data: unknown = bytes.toString();
      if (contentType.startsWith("application/json")) {
        data = JSON.parse(bytes.toString());
      } else if (contentType.startsWith("multipart/form-data")) {
        const form = await new Response(Uint8Array.from(bytes), {
          headers: { "Content-Type": contentType },
        }).formData();
        data = { tags: form.getAll("tag"), omitted: form.has("omit") };
      }

      res.writeHead(200, { "Content-Type": "application/json", "X-Fixture-Method": req.method ?? "" });
      res.end(
        JSON.stringify({
          path: url.pathname,
          method: req.method,
          query: Object.fromEntries(url.searchParams),
          data,
          client: req.headers["x-client"] ?? null,
          plugin: req.headers["x-plugin"] ?? null,
          reservedHeader: req.headers["prototype"] ?? null,
        }),
      );
    } catch {
      res.writeHead(400);
      res.end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected a loopback TCP server");
  }

  return {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}
