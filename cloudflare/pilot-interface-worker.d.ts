// Public Fetch API contract shared by the Node adapter and the edge runtime.
declare const handler: {
  fetch(request: Request, environment: Record<string, unknown>, context?: unknown): Promise<Response>;
};
export default handler;
export function signedCookie(secret: string, tenant?: string | number, now?: number): Promise<string>;
export function validCookie(value: string, secret: string, now?: number, mode?: string): Promise<boolean>;
