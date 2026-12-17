import { describe, expect, test } from "bun:test";
import { NodeRuntime } from "node-web-session";
import { request } from "../src/index";
import { startHttpFixture } from "./fixtures/http";

describe("Ferre with Node Web Session", () => {
  test("keeps the root independent of clients created inside an active session", async () => {
    const http = await startHttpFixture();
    try {
      await NodeRuntime.run(async () => {
        const first = request.new(`${http.origin}/first`, {
          allowedMethods: ["get"],
          headers: { "X-Client": "first" },
        });

        const rootResponse = await request.post(`${http.origin}/root`);
        expect(rootResponse.method).toBe("POST");
        expect(rootResponse.path).toBe("/root");
        expect(rootResponse.client).toBeNull();

        const second = request.new(`${http.origin}/second`);
        const secondResponse = await second.get("/records");
        expect(secondResponse.path).toBe("/second/records");
        expect(secondResponse.client).toBeNull();
        expect((await first.get("/records")).client).toBe("first");
      }, { url: `${http.origin}/session` });
    } finally {
      await http.close();
    }
  });

  test("keeps explicit clients and their HTTP requests separated across overlapping sessions", async () => {
    const left = await startHttpFixture();
    try {
      const right = await startHttpFixture();
      try {
        const ready = Promise.withResolvers<void>();
        const run = ({ origin, name }: { origin: string; name: string }) =>
          NodeRuntime.run(async () => {
            const initial = sessionStorage.getItem("request-id");
            sessionStorage.setItem("request-id", name);
            const client = request.new(`${origin}/${name}/api`, { headers: { "X-Client": name } });
            await ready.promise;

            const reply = await client.get("/records");
            return { initial, reply, id: sessionStorage.getItem("request-id"), path: location.pathname };
          }, { url: `${origin}/${name}/page` });

        const results = Promise.all([run({ origin: left.origin, name: "left" }), run({ origin: right.origin, name: "right" })]);
        ready.resolve();
        const [first, second] = await results;

        expect(left.requests).toEqual(["GET /left/api/records"]);
        expect(right.requests).toEqual(["GET /right/api/records"]);
        for (const [name, result] of [["left", first], ["right", second]] as const) {
          expect(result.reply.client, name).toBe(name);
          expect(result.reply.path, name).toBe(`/${name}/api/records`);
          expect(result.initial, name).toBeNull();
          expect(result.id, name).toBe(name);
          expect(result.path, name).toBe(`/${name}/page`);
        }
      } finally {
        await right.close();
      }
    } finally {
      await left.close();
    }
  });
});
