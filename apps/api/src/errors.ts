export class AppError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public publicCode?: string,
  ) {
    super(message);
  }
}
