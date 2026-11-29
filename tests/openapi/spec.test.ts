import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/openapi.json/route";
import { buildOpenApiSpec } from "@/lib/openapi/spec";

const REPO_ROOT = resolve(import.meta.dirname, "..", "..");

describe("OpenAPI specification", () => {
  it("matches committed openapi.json without drift", () => {
    const committed = JSON.parse(readFileSync(join(REPO_ROOT, "openapi.json"), "utf8"));
    expect(committed).toEqual(buildOpenApiSpec());
  });

  it("serves OpenAPI 3.1 from GET /api/openapi.json", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.openapi).toBe("3.1.0");
    expect(body).toEqual(buildOpenApiSpec());
  });

  it("defines IdempotencyKey parameter and attaches it to mutating operations", () => {
    const spec = buildOpenApiSpec();
    expect(spec.components.parameters.IdempotencyKey).toEqual({
      name: "Idempotency-Key",
      in: "header",
      required: false,
      description: "Optional caller-supplied key to safely retry mutating requests without duplicating side effects.",
      schema: { type: "string", minLength: 1, maxLength: 255 },
    });

    for (const methods of Object.values(spec.paths)) {
      for (const [method, operation] of Object.entries(methods)) {
        const params = (operation as { parameters?: Array<Record<string, unknown>> }).parameters ?? [];
        const hasIdempotencyRef = params.some((p) => p.$ref === "#/components/parameters/IdempotencyKey");
        if (method === "post" || method === "put" || method === "patch") {
          expect(hasIdempotencyRef).toBe(true);
        } else {
          expect(hasIdempotencyRef).toBe(false);
        }
      }
    }
  });

  it("defines RFC 9457 Problem Details ErrorResponse schema", () => {
    const spec = buildOpenApiSpec();
    const schema = spec.components.schemas.ErrorResponse as {
      type: string;
      required: string[];
      properties: Record<string, unknown>;
    };
    expect(schema.type).toBe("object");
    expect(schema.required).toEqual(["type", "title", "status", "retryable"]);
    expect(Object.keys(schema.properties)).toEqual(
      expect.arrayContaining(["type", "title", "status", "detail", "instance", "retryable", "traceId", "error"]),
    );
  });
});
