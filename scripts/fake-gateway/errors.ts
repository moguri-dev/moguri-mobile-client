/** A refusal in the service's shape: `{ error: { code, message } }` with an HTTP status. */
export class GatewayError extends Error { constructor(readonly status: number, readonly code: string, message: string) { super(message); } }
