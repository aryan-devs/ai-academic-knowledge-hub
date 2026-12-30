import jwt from 'jsonwebtoken';
import {
  getJwtSecret,
  JWT_ALGORITHM,
  JWT_AUDIENCE,
  JWT_ISSUER
} from '../config/jwt.js';

function rejectUnauthorized(res) {
  return res.status(401).json({
    error: 'UNAUTHORIZED',
    message: 'A valid bearer token is required.'
  });
}

export function authenticateToken(req, res, next) {
  const authorization = req.get('authorization') || '';
  const [scheme, token, ...extra] = authorization.trim().split(/\s+/);

  if (scheme !== 'Bearer' || !token || extra.length > 0) {
    return rejectUnauthorized(res);
  }

  try {
    const payload = jwt.verify(token, getJwtSecret(), {
      algorithms: [JWT_ALGORITHM],
      audience: JWT_AUDIENCE,
      issuer: JWT_ISSUER
    });

    if (!payload || typeof payload !== 'object' || typeof payload.sub !== 'string') {
      return rejectUnauthorized(res);
    }

    req.auth = { userId: payload.sub };
    return next();
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) {
      return rejectUnauthorized(res);
    }

    return next(error);
  }
}
