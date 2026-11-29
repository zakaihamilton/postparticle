import { describe, expect, it, vi } from "vitest";
import { InMemoryIdempotencyStore, withIdempotency } from "@/lib/http/idempotency";

describe("idempotency", () => {
  it("passes through non-mutating requests and requests without Idempotency-Key", async () => {
    const store = new InMemoryIdempotencyStore();
    const handler = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const getRes = await withIdempotency(
      new Request("https://example.com/api/test", {
        method: "GET",
        headers: { "Idempotency-Key": "key-1" },
      }),
      handler,
      { store },
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("Idempotency-Replayed")).toBeNull();

    const noKeyRes = await withIdempotency(new Request("https://example.com/api/test", { method: "POST" }), handler, {
      store,
    });
    expect(noKeyRes.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("returns 400 Problem Details when Idempotency-Key is empty or exceeds 255 characters", async () => {
    const store = new InMemoryIdempotencyStore();
    const handler = vi.fn(async () => new Response("ok", { status: 200 }));

    const emptyRes = await withIdempotency(
      new Request("https://example.com/api/test", {
        method: "POST",
        headers: { "Idempotency-Key": "   " },
      }),
      handler,
      { store },
    );
    expect(emptyRes.status).toBe(400);
    expect(emptyRes.headers.get("Content-Type")).toBe("application/problem+json");
    expect((await emptyRes.json()).retryable).toBe(false);

    const longRes = await withIdempotency(
      new Request("https://example.com/api/test", {
        method: "POST",
        headers: { "Idempotency-Key": "a".repeat(256) },
      }),
      handler,
      { store },
    );
    expect(longRes.status).toBe(400);
    expect(handler).not.toHaveBeenCalled();
  });

  it("caches non-5xx responses scoped by method + pathname + key and replays with Idempotency-Replayed: true", async () => {
    const store = new InMemoryIdempotencyStore();
    let count = 0;
    const handler = vi.fn(async () => {
      count += 1;
      return new Response(JSON.stringify({ count }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    });

    const first = await withIdempotency(
      new Request("https://example.com/api/items", {
        method: "POST",
        headers: { "Idempotency-Key": "same-key" },
      }),
      handler,
      { store },
    );
    expect(first.status).toBe(201);
    expect(first.headers.get("Idempotency-Replayed")).toBeNull();
    expect(await first.json()).toEqual({ count: 1 });

    const replay = await withIdempotency(
      new Request("https://example.com/api/items", {
        method: "POST",
        headers: { "Idempotency-Key": "same-key" },
      }),
      handler,
      { store },
    );
    expect(replay.status).toBe(201);
    expect(replay.headers.get("Idempotency-Replayed")).toBe("true");
    expect(await replay.json()).toEqual({ count: 1 });
    expect(handler).toHaveBeenCalledTimes(1);

    const differentPath = await withIdempotency(
      new Request("https://example.com/api/other", {
        method: "POST",
        headers: { "Idempotency-Key": "same-key" },
      }),
      handler,
      { store },
    );
    expect(differentPath.headers.get("Idempotency-Replayed")).toBeNull();
    expect(await differentPath.json()).toEqual({ count: 2 });
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("returns 409 retryable Problem Details when a request with the same key is in flight", async () => {
    const store = new InMemoryIdempotencyStore();
    let releaseHandler!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseHandler = resolve;
    });

    const firstPromise = withIdempotency(
      new Request("https://example.com/api/items", {
        method: "POST",
        headers: { "Idempotency-Key": "in-flight-key" },
      }),
      async () => {
        await gate;
        return new Response(JSON.stringify({ done: true }), { status: 200 });
      },
      { store },
    );

    const conflict = await withIdempotency(
      new Request("https://example.com/api/items", {
        method: "POST",
        headers: { "Idempotency-Key": "in-flight-key" },
      }),
      async () => new Response("should not run", { status: 200 }),
      { store },
    );

    expect(conflict.status).toBe(409);
    expect(conflict.headers.get("Content-Type")).toBe("application/problem+json");
    expect((await conflict.json()).retryable).toBe(true);

    releaseHandler();
    const first = await firstPromise;
    expect(first.status).toBe(200);
  });

  it("does not cache 5xx responses and releases lock on 5xx or thrown errors", async () => {
    const store = new InMemoryIdempotencyStore();
    let attempt = 0;

    const fail500 = await withIdempotency(
      new Request("https://example.com/api/items", {
        method: "POST",
        headers: { "Idempotency-Key": "retry-key" },
      }),
      async () => {
        attempt += 1;
        return new Response("server error", { status: 500 });
      },
      { store },
    );
    expect(fail500.status).toBe(500);

    await expect(
      withIdempotency(
        new Request("https://example.com/api/items", {
          method: "POST",
          headers: { "Idempotency-Key": "retry-key" },
        }),
        async () => {
          attempt += 1;
          throw new Error("boom");
        },
        { store },
      ),
    ).rejects.toThrow("boom");

    const success = await withIdempotency(
      new Request("https://example.com/api/items", {
        method: "POST",
        headers: { "Idempotency-Key": "retry-key" },
      }),
      async () => {
        attempt += 1;
        return new Response(JSON.stringify({ attempt }), { status: 200 });
      },
      { store },
    );
    expect(success.status).toBe(200);
    expect(await success.json()).toEqual({ attempt: 3 });
  });

  it("evicts oldest entries when maxEntries is exceeded", () => {
    const store = new InMemoryIdempotencyStore({ maxEntries: 2 });
    store.set("k1", { status: 200, headers: [], body: "1", createdAt: 1 });
    store.set("k2", { status: 200, headers: [], body: "2", createdAt: 2 });
    store.set("k3", { status: 200, headers: [], body: "3", createdAt: 3 });

    expect(store.get("k1")).toBeNull();
    expect(store.get("k2")?.body).toBe("2");
    expect(store.get("k3")?.body).toBe("3");
  });
});
