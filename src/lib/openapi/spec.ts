interface OpenApiDocument {
  openapi: "3.1.0";
  info: { title: string; version: string; description: string };
  servers: Array<{ url: string; description: string }>;
  components: {
    securitySchemes: Record<string, Record<string, unknown>>;
    parameters: Record<string, Record<string, unknown>>;
    schemas: Record<string, Record<string, unknown>>;
  };
  paths: Record<string, Record<string, unknown>>;
}

type HttpMethod = "get" | "post" | "put" | "patch" | "delete";

const ROUTES: ReadonlyArray<readonly [string, ReadonlyArray<HttpMethod>]> = [
  [
    "/api/auth/{action}",
    [
      "post"
    ]
  ],
  [
    "/api/local-media/{path}",
    [
      "get"
    ]
  ],
  [
    "/api/manage/projects",
    [
      "get"
    ]
  ],
  [
    "/api/manage/projects/catalog",
    [
      "get",
      "post"
    ]
  ],
  [
    "/api/manage/projects/catalog/{projectId}",
    [
      "delete",
      "patch"
    ]
  ],
  [
    "/api/manage/projects/{projectId}",
    [
      "get"
    ]
  ],
  [
    "/api/manage/projects/{projectId}/article-metadata-index",
    [
      "get",
      "post"
    ]
  ],
  [
    "/api/manage/projects/{projectId}/articles/{slug}",
    [
      "get",
      "post",
      "put"
    ]
  ],
  [
    "/api/manage/projects/{projectId}/articles/{slug}/history",
    [
      "get"
    ]
  ],
  [
    "/api/manage/projects/{projectId}/content-checkpoint",
    [
      "post"
    ]
  ],
  [
    "/api/manage/projects/{projectId}/dashboard",
    [
      "get"
    ]
  ],
  [
    "/api/manage/projects/{projectId}/documents/{key}",
    [
      "get",
      "post",
      "put"
    ]
  ],
  [
    "/api/manage/projects/{projectId}/documents/{key}/history",
    [
      "get"
    ]
  ],
  [
    "/api/manage/projects/{projectId}/editor",
    [
      "get"
    ]
  ],
  [
    "/api/manage/projects/{projectId}/media",
    [
      "get",
      "post"
    ]
  ],
  [
    "/api/manage/projects/{projectId}/media/{id}",
    [
      "delete",
      "get",
      "patch"
    ]
  ],
  [
    "/api/manage/projects/{projectId}/media/{id}/{action}",
    [
      "get",
      "post",
      "put"
    ]
  ],
  [
    "/api/manage/projects/{projectId}/members",
    [
      "get",
      "post"
    ]
  ],
  [
    "/api/manage/users",
    [
      "get",
      "post"
    ]
  ],
  [
    "/api/manage/users/{username}",
    [
      "patch"
    ]
  ],
  [
    "/api/manage/users/{username}/projects",
    [
      "get",
      "post"
    ]
  ],
  [
    "/api/manage/users/{username}/revoke",
    [
      "post"
    ]
  ],
  [
    "/api/openapi.json",
    [
      "get"
    ]
  ],
  [
    "/api/perminister/role-catalog",
    [
      "get"
    ]
  ],
  [
    "/api/v1/projects/{projectId}/articles",
    [
      "get"
    ]
  ],
  [
    "/api/v1/projects/{projectId}/articles/metadata",
    [
      "get"
    ]
  ],
  [
    "/api/v1/projects/{projectId}/articles/{slug}",
    [
      "get"
    ]
  ],
  [
    "/api/v1/projects/{projectId}/documents/{key}",
    [
      "get"
    ]
  ]
];

function toOperationId(method: HttpMethod, path: string): string {
  const camel = path
    .split("/")
    .filter((part) => part && part !== "api")
    .map((part) => part.replace(/[^A-Za-z0-9]/g, ""))
    .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1))
    .join("");
  return `${method}${camel || "Root"}`;
}

function tagForPath(path: string): string {
  const first = path.split("/").find((part) => part && part !== "api");
  if (!first || first === "health" || first === "live" || first === "ready" || first === "openapi.json") {
    return "System";
  }
  return first
    .split("-")
    .map((word) => word.slice(0, 1).toUpperCase() + word.slice(1))
    .join(" ");
}

function buildOperation(method: HttpMethod, path: string): Record<string, unknown> {
  const pathParams = Array.from(path.matchAll(/\{([^}]+)\}/g), (m) => ({
    name: m[1],
    in: "path",
    required: true,
    schema: { type: "string" },
  }));
  const tag = tagForPath(path);
  const op: Record<string, unknown> = {
    operationId: toOperationId(method, path),
    summary: `${method.toUpperCase()} ${path}`,
    tags: [tag],
    parameters: [{ $ref: "#/components/parameters/XTraceId" }, ...pathParams],
    responses: {
      "200": {
        description: "Success",
        content: { "application/json": { schema: { $ref: "#/components/schemas/GenericJsonObject" } } },
      },
      "400": {
        description: "Error response",
        content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } },
      },
    },
  };
  if (method === "post" || method === "put" || method === "patch") {
    op.requestBody = {
      required: false,
      content: { "application/json": { schema: { $ref: "#/components/schemas/GenericJsonObject" } } },
    };
  }
  if (tag !== "System") {
    op.security = [{ BearerAuth: [] }];
  }
  return op;
}

export function buildOpenApiSpec(): OpenApiDocument {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [path, methods] of ROUTES) {
    paths[path] = Object.fromEntries(methods.map((method) => [method, buildOperation(method, path)]));
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "Postparticle API",
      version: "0.1.0",
      description: "S3-backed workspace and public content delivery API for articles, media, and dynamic JSON.",
    },
    servers: [{ url: "/", description: "Current postparticle host" }],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description: "Perminister session JWT or service API key.",
        },
      },
      parameters: {
        XTraceId: {
          name: "X-Trace-Id",
          in: "header",
          required: false,
          description: "Optional cross-block correlation trace identifier.",
          schema: { type: "string", maxLength: 128 },
        },
      },
      schemas: {
        ErrorResponse: {
          type: "object",
          required: ["error"],
          properties: { error: { type: "string" } },
        },
        GenericJsonObject: {
          type: "object",
          additionalProperties: true,
        },
      },
    },
    paths,
  };
}
