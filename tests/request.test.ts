import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { request } from "../src/index";
import { startHttpFixture } from "./fixtures/http";

describe("Ferre HTTP", () => {
  let http: Awaited<ReturnType<typeof startHttpFixture>> | null = null;

  beforeAll(async () => {
    http = await startHttpFixture();
  });

  afterAll(async () => {
    await http?.close();
  });

  function fixture() {
    if (http === null) {
      throw new Error("HTTP fixture did not start");
    }
    return http;
  }

  test("rejects a method outside the instance allowlist without sending it", async () => {
    const { origin, requests } = fixture();
    const parent = request.new(origin, { allowedMethods: ["get"] });
    const child = parent.new("/child");
    const before = requests.length;

    await expect(Promise.resolve().then(() => parent("post", "/records"))).rejects.toThrow();
    await expect(Promise.resolve().then(() => child("post", "/records"))).rejects.toThrow();
    expect(requests).toHaveLength(before);
    expect(parent.post).toBeUndefined();
    expect(child.post).toBeUndefined();

    const response = await child.get("/records");
    expect(response.path).toBe("/child/records");
  });

  test("rejects an invalid URL before sending a request", async () => {
    const { origin, requests } = fixture();
    const client = request.new(origin);
    const before = requests.length;

    await expect(Promise.resolve().then(() => client.get("http://["))).rejects.toThrow();
    expect(requests).toHaveLength(before);
  });

  test.each(["setOption", "setOptions"] as const)("keeps reserved keys out of outgoing headers via %s", async (setter) => {
    const { origin } = fixture();
    const client = request.new(origin, { headers: { "X-Client": "instance" } });
    try {
      if (setter === "setOption") {
        client.setOption("headers.prototype", "unexpected");
      } else {
        client.setOptions({ "headers.prototype": "unexpected" });
      }
    } catch (error) {
      // The framework ignores the path, while ToolRoom rejects it explicitly.
      expect(error).toBeInstanceOf(TypeError);
    }

    const reply = await client.get("/records");
    expect(reply.client).toBe("instance");
    expect(reply.reservedHeader).toBeNull();
  });

  test("rejects unsuccessful HTTP responses with a readable status and body", async () => {
    const { origin } = fixture();
    const client = request.new(origin);

    await expect(client.get("/missing")).rejects.toMatchObject({
      response: expect.objectContaining({ status: 404 }),
      body: expect.objectContaining({ code: "not-found" }),
    });
    await expect(client.get("/text-error", null, { headers: { Accept: "text/plain" } })).rejects.toMatchObject({
      response: expect.objectContaining({ status: 503 }),
      body: "Unavailable fixture",
    });
  });

  test("lets an inherited error plugin translate an HTTP failure once", async () => {
    const { origin } = fixture();
    const parent = request.new(origin);
    let handled = 0;
    parent.use({
      async error(ctx) {
        handled++;
        return { ...ctx, error: Object.assign(new Error(), { status: ctx.response?.status }) };
      },
    });

    await expect(parent.new("").get("/missing")).rejects.toMatchObject({ status: 404 });
    expect(handled).toBe(1);
  });

  test("returns null for an unreadable JSON body while preserving HTTP failures", async () => {
    const { origin } = fixture();
    const client = request.new(origin);

    await expect(client.get("/text-error")).rejects.toMatchObject({
      response: expect.objectContaining({ status: 503 }),
      body: null,
    });
    expect(await client.get("/text")).toBeNull();
  });

  test("passes an aborted fetch to the error plugin without sending it", async () => {
    const { origin, requests } = fixture();
    const client = request.new(origin);
    const before = requests.length;
    client.use({
      error(ctx) {
        const aborted = ctx.error?.name === "AbortError" && !ctx.response;
        return { ...ctx, error: Object.assign(new Error(), { aborted }) };
      },
    });
    const controller = new AbortController();
    controller.abort();

    await expect(client.get("/aborted", null, { signal: controller.signal })).rejects.toMatchObject({ aborted: true });
    expect(requests).toHaveLength(before);
  });

  test("inherits parent options and keeps each client's effective options independent", async () => {
    const { origin } = fixture();
    const parent = request.new(`${origin}/parent`, { headers: { "X-Client": "parent" } });
    const child = parent.new("/child");
    const sibling = parent.new("/sibling");

    expect((await child.get("/records")).client).toBe("parent");
    child.setOptions({ headers: { "X-Client": "child" } });

    const childResponse = await child.get("/records");
    expect(childResponse.path).toBe("/parent/child/records");
    expect(childResponse.client).toBe("child");
    const parentResponse = await parent.get("/records");
    expect(parentResponse.path).toBe("/parent/records");
    expect(parentResponse.client).toBe("parent");
    expect((await sibling.get("/records")).client).toBe("parent");
  });

  test("uses nested options and gives request headers precedence for one call", async () => {
    const { origin } = fixture();
    const client = request.new(origin);
    client.setOption("headers.X-Client", "instance");

    expect(client.getOption("headers.X-Client")).toBe("instance");
    expect(client.getOptions("headers")).toMatchObject({ "X-Client": "instance" });
    expect((await client.get("/records", null, { headers: { "X-Client": "call" } })).client).toBe("call");
    expect((await client.get("/records")).client).toBe("instance");
  });

  test("combines existing query parameters with serialized GET data", async () => {
    const { origin } = fixture();
    const result = await request("get", `${origin}/records?source=fixture`, {
      filter: { enabled: false },
      tags: ["red", "blue"],
    });

    expect(result.query.source).toBe("fixture");
    expect(result.query["filter[enabled]"]).toBe("false");
    expect(result.query["tags[0]"]).toBe("red");
    expect(result.query["tags[1]"]).toBe("blue");
  });

  test.each(["post", "put", "patch"] as const)("sends JSON through the %s helper", async (method) => {
    const { origin } = fixture();
    const client = request.new(origin);
    const result = await client[method](
      "/records",
      { title: "draft" },
      { headers: { "Content-Type": "application/json; charset=UTF-8" } },
    );

    expect(result.method).toBe(method.toUpperCase());
    expect(result.data.title).toBe("draft");
  });

  test("sends DELETE through the delete helper", async () => {
    const { origin } = fixture();
    const result = await request.delete(`${origin}/records`);
    expect(result.method).toBe("DELETE");
  });

  test.each(["head", "options"] as const)("sends %s and returns a usable full response", async (method) => {
    const { origin } = fixture();
    const client = request.new(origin);
    const response: Response = await client[method]("/records", null, { resolveWithFullResponse: true });

    expect(response.status).toBe(200);
    expect(response.headers.get("x-fixture-method")).toBe(method.toUpperCase());
    if (method === "options") {
      expect((await response.json()).path).toBe("/records");
    }
  });

  test("serializes object data as multipart with repeated values", async () => {
    const { origin } = fixture();
    const result = await request.post(`${origin}/multipart`, { tag: ["red", "blue"], omit: null });

    expect(result.data.tags).toEqual(["red", "blue"]);
    expect(result.data.omitted).toBe(false);
  });

  test("sends a native FormData body with its multipart boundary intact", async () => {
    const { origin } = fixture();
    const form = new FormData();
    form.append("tag", "native");
    const result = await request.post(`${origin}/multipart`, form);

    expect(result.data.tags).toEqual(["native"]);
  });

  test("decodes responses through the selected text or binary representation", async () => {
    const { origin } = fixture();
    const client = request.new(origin);

    expect(await client.get("/text", null, { headers: { Accept: "text/plain" } })).toBe("Fixture text");
    const blob: Blob = await client.get("/bytes", null, { headers: { Accept: "blob" } });
    const buffer: ArrayBuffer = await client.get("/bytes", null, { headers: { Accept: "arraybuffer" } });
    expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([0, 42, 255]);
    expect([...new Uint8Array(buffer)]).toEqual([0, 42, 255]);
  });

  test("resolves a relative URL with urls.node outside a web session", async () => {
    const { origin } = fixture();
    const client = request.new("/api", { urls: { node: origin } });
    const response = await client.get("/records");
    expect(response.path).toBe("/api/records");
  });

  test("rewrites the configured absolute API prefix to the Node destination", async () => {
    const api = await startHttpFixture();
    try {
      const { origin } = fixture();
      const client = request.new("", { urls: { api: `${api.origin}/api`, node: `${origin}/node` } });
      const response = await client.get(`${api.origin}/api/records`);

      expect(response.path).toBe("/node/records");
      expect(api.requests).toHaveLength(0);
    } finally {
      await api.close();
    }
  });

  test("runs inherited request and response plugins until ejected from that client", async () => {
    const { origin } = fixture();
    const parent = request.new(origin);
    parent.use({
      request(ctx) {
        ctx.options.headers["X-Plugin"] = "active";
      },
      response(ctx) {
        return { ...ctx, body: { ...ctx.body, transformed: true } };
      },
    });
    const child = parent.new("/child");
    const childOnly = child.use({
      request(ctx) {
        ctx.options.headers["X-Plugin"] = "child-only";
      },
    });

    const before = await child.get("/records");
    expect(before.plugin).toBe("child-only");
    expect(before.transformed).toBe(true);
    expect((await parent.get("/records")).plugin).toBe("active");

    child.eject(childOnly);
    expect((await child.get("/records")).plugin).toBe("active");
  });
});
