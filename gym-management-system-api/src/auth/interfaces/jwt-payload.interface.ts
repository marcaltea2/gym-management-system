export interface JwtPayload {
  sub: string; // User ID
  sid: string; // Authentication session ID
  jti: string;
  iat?: number;
  exp?: number;
}