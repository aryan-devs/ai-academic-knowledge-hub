import { Router } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import User from '../models/User.js';
import { authenticateToken } from '../middleware/auth.js';
import {
  getJwtExpiry,
  getJwtSecret,
  JWT_ALGORITHM,
  JWT_AUDIENCE,
  JWT_ISSUER
} from '../config/jwt.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BCRYPT_SALT_ROUNDS = 12;
const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_BYTES = 72;
const REGISTRATION_RESPONSE = {
  message: 'If registration was accepted, you can now sign in.'
};

function getCredentials(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return null;
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (
    email.length > 254 ||
    !EMAIL_PATTERN.test(email) ||
    Array.from(password).length < MIN_PASSWORD_LENGTH ||
    Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES
  ) {
    return null;
  }

  return { email, password };
}

function publicUser(user) {
  return {
    id: user._id.toString(),
    email: user.email
  };
}

function invalidInput(res) {
  return res.status(400).json({
    error: 'INVALID_INPUT',
    message: 'Provide a valid email and a password between 12 characters and 72 UTF-8 bytes.'
  });
}

export function createAuthRouter({
  UserModel = User,
  passwordHasher = bcrypt
} = {}) {
  const authRouter = Router();
  let dummyPasswordHashPromise;

  function getDummyPasswordHash() {
    if (!dummyPasswordHashPromise) {
      dummyPasswordHashPromise = passwordHasher.hash(
        randomBytes(32).toString('hex'),
        BCRYPT_SALT_ROUNDS
      );
    }

    return dummyPasswordHashPromise;
  }

  authRouter.post('/register', async (req, res, next) => {
    const credentials = getCredentials(req.body);
    if (!credentials) {
      return invalidInput(res);
    }

    try {
      const passwordHash = await passwordHasher.hash(credentials.password, BCRYPT_SALT_ROUNDS);
      await UserModel.create({
        email: credentials.email,
        passwordHash
      });

      return res.status(202).json(REGISTRATION_RESPONSE);
    } catch (error) {
      if (error.code === 11000) {
        return res.status(202).json(REGISTRATION_RESPONSE);
      }

      return next(error);
    }
  });

  authRouter.post('/login', async (req, res, next) => {
    const credentials = getCredentials(req.body);
    if (!credentials) {
      return invalidInput(res);
    }

    try {
      const dummyPasswordHash = await getDummyPasswordHash();
      const user = await UserModel.findOne({ email: credentials.email }).select('+passwordHash');
      const passwordHash = user ? user.passwordHash : dummyPasswordHash;
      const passwordMatches = await passwordHasher.compare(credentials.password, passwordHash);

      if (!user || !passwordMatches) {
        return res.status(401).json({
          error: 'INVALID_CREDENTIALS',
          message: 'Email or password is incorrect.'
        });
      }

      const token = jwt.sign(
        { sub: user._id.toString() },
        getJwtSecret(),
        {
          algorithm: JWT_ALGORITHM,
          audience: JWT_AUDIENCE,
          expiresIn: getJwtExpiry(),
          issuer: JWT_ISSUER
        }
      );

      return res.status(200).json({
        token,
        user: publicUser(user)
      });
    } catch (error) {
      return next(error);
    }
  });

  authRouter.get('/me', authenticateToken, async (req, res, next) => {
    try {
      const user = await UserModel.findById(req.auth.userId).select('_id email');
      if (!user) {
        return res.status(401).json({
          error: 'UNAUTHORIZED',
          message: 'A valid bearer token is required.'
        });
      }

      return res.status(200).json({ user: publicUser(user) });
    } catch (error) {
      return next(error);
    }
  });

  return authRouter;
}

export default createAuthRouter();
