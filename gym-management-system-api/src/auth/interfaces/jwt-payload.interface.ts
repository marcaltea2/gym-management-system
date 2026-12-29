export interface JwtPayload {
  sub: string; // User ID
  sid: string; // Authentication session ID
  iat?: number;
  exp?: number;
}