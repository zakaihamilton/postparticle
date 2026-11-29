import { createProblemResponse } from "./problem-details";

export interface StoredIdempotentResponse {
  status: number;
  headers: Array<[string, string]>;
  body: string;
  createdAt: number;
}

export interface IdempotencyStore {
  get(key: string): Promise<StoredIdempotentResponse | null> | StoredIdempotentResponse | null;
  set(key: string, response: StoredIdempotentResponse, ttlMs: number): Promise<void> | void;
  acquireLock(key: string, ttlMs: number): Promise<boolean> | boolean;
  releaseLock(key: string): Promise<void> | void;
}

export interface InMemoryIdempotencyStoreOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_LOCK_TTL_MS = 30 * 1000;
const DEFAULT_MAX_ENTRIES = 1000;
const NON_MUTATING_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

interface CacheEntry {
  value: StoredIdempotentResponse;
  expiresAt: number;
}

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly locks = new Map<string, number>();
  private readonly defaultTtlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(options: InMemoryIdempotencyStoreOptions = {}) {
    this.defaultTtlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.now = options.now ?? (() => Date.now());
  }

  get(key: string): StoredIdempotentResponse | null {
    const entry = this.entries.get(key);
    if (!entry) {
      return null;
    }
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return null;
    }
    return entry.value;
  }

  set(key: string, response: StoredIdempotentResponse, ttlMs = this.defaultTtlMs): void {
    this.evictExpired();
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, {
      value: response,
      expiresAt: this.now() + ttlMs,
    });
  }

  acquireLock(key: string, ttlMs = DEFAULT_LOCK_TTL_MS): boolean {
    const currentNow = this.now();
    const existing = this.locks.get(key);
    if (existing !== undefined && existing > currentNow) {
      return false;
    }
    this.locks.set(key, currentNow + ttlMs);
    return true;
  }

  releaseLock(key: string): void {
    this.locks.delete(key);
  }

  private evictExpired(): void {
    const currentNow = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= currentNow) {
        this.entries.delete(key);
      }
    }
  }
}

export interface WithIdempotencyOptions {
  store?: IdempotencyStore;
  ttlMs?: number;
  lockTtlMs?: number;
  headerName?: string;
  traceId?: string;
}

const defaultStore = new InMemoryIdempotencyStore();

export async function withIdempotency(
  request: Request,
  handler: () => Promise<Response>,
  options: WithIdempotencyOptions = {},
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (NON_MUTATING_METHODS.has(method)) {
    return handler();
  }

  const headerName = options.headerName ?? "Idempotency-Key";
  const rawKey = request.headers.get(headerName);
  if (rawKey === null) {
    return handler();
  }

  const traceId = options.traceId ?? request.headers.get("X-Trace-Id") ?? undefined;
  const trimmedKey = rawKey.trim();
  if (trimmedKey.length < 1 || trimmedKey.length > 255) {
    return createProblemResponse({
      status: 400,
      title: "Invalid Idempotency-Key",
      detail: "Idempotency-Key header must be between 1 and 255 characters.",
      retryable: false,
      traceId,
    });
  }

  const pathname = new URL(request.url).pathname;
  const scopedKey = `${method}:${pathname}:${trimmedKey}`;
  const store = options.store ?? defaultStore;
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const lockTtlMs = options.lockTtlMs ?? DEFAULT_LOCK_TTL_MS;

  const cached = await store.get(scopedKey);
  if (cached) {
    const headers = new Headers(cached.headers);
    headers.set("Idempotency-Replayed", "true");
    return new Response(cached.body, {
      status: cached.status,
      headers,
    });
  }

  const acquired = await store.acquireLock(scopedKey, lockTtlMs);
  if (!acquired) {
    return createProblemResponse({
      status: 409,
      title: "Idempotent Request In Progress",
      detail: "A request with this Idempotency-Key is currently being processed.",
      retryable: true,
      traceId,
    });
  }

  try {
    const response = await handler();
    if (response.status < 500) {
      const body = await response.clone().text();
      await store.set(
        scopedKey,
        {
          status: response.status,
          headers: Array.from(response.headers.entries()),
          body,
          createdAt: Date.now(),
        },
        ttlMs,
      );
    }
    return response;
  } finally {
    await store.releaseLock(scopedKey);
  }
}
