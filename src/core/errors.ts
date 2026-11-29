/** One error shape for every surface: a code, a message without stored content, and a ready corrected call. */
export type Fix = {tool: string; arguments: Record<string, unknown>};
export class QError extends Error {
  constructor(readonly code: string, message: string, readonly fix?: Fix, readonly extra: Record<string, unknown> = {}) {
    super(message);
  }
  toJSON() {
    return {error: this.code, message: this.message, ...(this.fix ? {fix: this.fix} : {}), ...this.extra};
  }
}
export const fail = (code: string, message: string, fix?: Fix, extra?: Record<string, unknown>): never => {
  throw new QError(code, message, fix, extra);
};
/** HTTP status for a core error code. */
export function status(code: string) {
  return ({UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, GONE: 410, CONFLICT: 409, TOO_LARGE: 413, BUSY: 429, LIMIT: 429} as Record<string, number>)[code] ?? 400;
}
