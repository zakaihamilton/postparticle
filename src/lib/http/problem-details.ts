export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  retryable: boolean;
  traceId?: string;
  error?: string;
  [key: string]: unknown;
}

export interface ProblemDetailsOptions {
  status: number;
  title: string;
  type?: string;
  detail?: string;
  instance?: string;
  retryable?: boolean;
  traceId?: string;
  error?: string;
  retryAfterSeconds?: number;
  extensions?: Record<string, unknown>;
}

const RETRYABLE_STATUS_CODES = new Set([408, 429, 502, 503, 504]);

export function isRetryableStatus(status: number): boolean {
  return RETRYABLE_STATUS_CODES.has(status);
}

export function createProblemDetails(options: ProblemDetailsOptions): ProblemDetails {
  const problem: ProblemDetails = {
    ...(options.extensions ?? {}),
    type: options.type ?? "about:blank",
    title: options.title,
    status: options.status,
    retryable: options.retryable ?? isRetryableStatus(options.status),
  };

  if (options.detail !== undefined) {
    problem.detail = options.detail;
  }
  if (options.instance !== undefined) {
    problem.instance = options.instance;
  }
  if (options.traceId !== undefined) {
    problem.traceId = options.traceId;
  }
  problem.error = options.error ?? options.detail ?? options.title;

  return problem;
}

export function createProblemResponse(options: ProblemDetailsOptions): Response {
  const body = createProblemDetails(options);
  const headers = new Headers({
    "Content-Type": "application/problem+json",
  });

  if (options.traceId) {
    headers.set("X-Trace-Id", options.traceId);
  }
  if (options.retryAfterSeconds !== undefined) {
    headers.set("Retry-After", String(Math.max(0, Math.ceil(options.retryAfterSeconds))));
  }

  return new Response(JSON.stringify(body), {
    status: options.status,
    headers,
  });
}
