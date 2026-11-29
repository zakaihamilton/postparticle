import { describe, expect, it } from "vitest";
import { createProblemDetails, createProblemResponse, isRetryableStatus } from "@/lib/http/problem-details";

describe("problem-details", () => {
  it("identifies retryable HTTP status codes", () => {
    for (const status of [408, 429, 502, 503, 504]) {
      expect(isRetryableStatus(status)).toBe(true);
    }
    for (const status of [400, 401, 403, 404, 409, 422, 500]) {
      expect(isRetryableStatus(status)).toBe(false);
    }
  });

  it("creates RFC 9457 problem details with defaults and overrides", () => {
    const problem = createProblemDetails({
      status: 503,
      title: "Service Unavailable",
      detail: "Upstream storage is restarting.",
      instance: "/api/manage/projects/catalog",
      traceId: "trace-123",
    });

    expect(problem).toEqual({
      type: "about:blank",
      title: "Service Unavailable",
      status: 503,
      detail: "Upstream storage is restarting.",
      instance: "/api/manage/projects/catalog",
      retryable: true,
      traceId: "trace-123",
      error: "Upstream storage is restarting.",
    });
  });

  it("returns application/problem+json Response with optional X-Trace-Id and Retry-After", async () => {
    const response = createProblemResponse({
      status: 429,
      title: "Too Many Requests",
      type: "https://example.com/probs/rate-limit",
      detail: "Rate limit exceeded.",
      traceId: "trace-abc",
      retryAfterSeconds: 12.2,
    });

    expect(response.status).toBe(429);
    expect(response.headers.get("Content-Type")).toBe("application/problem+json");
    expect(response.headers.get("X-Trace-Id")).toBe("trace-abc");
    expect(response.headers.get("Retry-After")).toBe("13");

    const body = await response.json();
    expect(body).toEqual({
      type: "https://example.com/probs/rate-limit",
      title: "Too Many Requests",
      status: 429,
      detail: "Rate limit exceeded.",
      retryable: true,
      traceId: "trace-abc",
      error: "Rate limit exceeded.",
    });
  });
});
