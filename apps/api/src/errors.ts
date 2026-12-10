export class AppError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public publicCode?: string,
  ) {
    super(message);
  }
}

// Drizzle wraps driver errors, so the SQLSTATE can sit one or two causes down.
export function isUniqueViolation(error: unknown): boolean {
  for (let current = error, depth = 0; current && typeof current === 'object' && depth < 4; depth++) {
    if ((current as { code?: unknown }).code === '23505') return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
