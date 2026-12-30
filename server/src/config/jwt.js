export const JWT_ALGORITHM = 'HS256';
export const JWT_ISSUER = 'knowledge-hub-api';
export const JWT_AUDIENCE = 'knowledge-hub';

export function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
    const error = new Error('JWT_SECRET must be configured with at least 32 bytes.');
    error.status = 500;
    throw error;
  }

  return secret;
}

export function getJwtExpiry() {
  return process.env.JWT_EXPIRES_IN || '1h';
}
