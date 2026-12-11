export type ErrorCode =
  | "BAD_REQUEST"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT_STATE"
  | "VALIDATION_ERROR"
  | "INTERNAL_ERROR";

export type ActionResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: {
        code: ErrorCode;
        message: string;
        fieldErrors?: Record<string, string[]>;
      };
    };

export class DomainError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly fieldErrors?: Record<string, string[]>
  ) {
    super(message);
  }
}

export function toActionError(err: unknown): ActionResult<never> {
  if (err instanceof DomainError) {
    return {
      ok: false,
      error: { code: err.code, message: err.message, fieldErrors: err.fieldErrors },
    };
  }
  return {
    ok: false,
    error: { code: "INTERNAL_ERROR", message: "Ocurrió un error inesperado. Intenta nuevamente." },
  };
}
