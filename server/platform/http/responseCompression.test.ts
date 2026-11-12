import express from "express";
import http, { type IncomingHttpHeaders, type Server } from "node:http";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createResponseCompression } from "./responseCompression.ts";

const snapshot = { messages: Array.from({ length: 200 }, (_, index) => ({
  role: "assistant", content: `Message ${index}: ${"Session history with tool output. ".repeat(30)}`,
})) };
const original = Buffer.from(JSON.stringify(snapshot));
let server: Server;
let port: number;

beforeAll(async () => {
  const app = express();
  app.use(createResponseCompression());
  app.get("/history", (_req, res) => res.json(snapshot));
  app.get("/small", (_req, res) => res.json({ ok: true }));
  app.get("/private", (_req, res) => res.set("Cache-Control", "no-transform").json(snapshot));
  app.get("/stream", (req, res) => {
    res.type("text/event-stream");
    // Exceed the compression threshold: exclusion must not depend on size.
    res.write(`data: ${"live event".repeat(200)}\n\n`);
    req.on("close", () => res.end());
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected a TCP address");
  port = address.port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

function request(path: string, encoding: string): Promise<{ headers: IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path, headers: { "Accept-Encoding": encoding } }, res => {
      const chunks: Buffer[] = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve({ headers: res.headers, body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    req.on("error", reject);
  });
}

describe("response compression", () => {
  it("gzips large JSON and preserves the decoded snapshot", async () => {
    const { headers, body } = await request("/history", "gzip");
    expect(headers["content-encoding"]).toBe("gzip");
    expect(headers.vary).toContain("Accept-Encoding");
    expect(headers["content-length"]).toBeUndefined();
    expect(gunzipSync(body)).toEqual(original);
    expect(body.length).toBeLessThan(original.length / 2);
  });

  it("negotiates Brotli when supported by the client", async () => {
    const { headers, body } = await request("/history", "br");
    expect(headers["content-encoding"]).toBe("br");
    expect(brotliDecompressSync(body)).toEqual(original);
    expect(body.length).toBeLessThan(original.length / 2);
  });

  it("preserves uncompressed responses for identity-only clients", async () => {
    const { headers, body } = await request("/history", "identity");
    expect(headers["content-encoding"]).toBeUndefined();
    expect(body).toEqual(original);
  });

  it("does not compress small responses", async () => {
    const { headers, body } = await request("/small", "gzip");
    expect(headers["content-encoding"]).toBeUndefined();
    expect(JSON.parse(body.toString())).toEqual({ ok: true });
  });

  it("respects Cache-Control: no-transform", async () => {
    const { headers, body } = await request("/private", "gzip");
    expect(headers["content-encoding"]).toBeUndefined();
    expect(body).toEqual(original);
  });

  it("delivers SSE immediately without compression or waiting for the stream to end", async () => {
    await new Promise<void>((resolve, reject) => {
      const req = http.get({ host: "127.0.0.1", port, path: "/stream", headers: { "Accept-Encoding": "gzip, br" } }, res => {
        res.once("data", chunk => {
          try {
            expect(res.headers["content-encoding"]).toBeUndefined();
            expect(chunk.toString()).toContain("data: live event");
            resolve();
          } catch (error) {
            reject(error);
          } finally {
            req.destroy();
          }
        });
        res.on("error", reject);
      });
      req.setTimeout(1500, () => {
        req.destroy();
        reject(new Error("SSE event was buffered instead of delivered immediately"));
      });
      req.on("error", reject);
    });
  });
});
