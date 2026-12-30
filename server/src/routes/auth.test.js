import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import express from 'express';
import { test } from 'node:test';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import app from '../app.js';
import User from '../models/User.js';
import { createAuthRouter } from './auth.js';
import {
  JWT_ALGORITHM,
  JWT_AUDIENCE,
  JWT_ISSUER
} from '../config/jwt.js';

const testMongoUri = process.env.MONGODB_TEST_URI;
const testSecret = randomBytes(32).toString('hex');
const integrationEmail = `auth-test-${randomUUID()}@example.com`;
const password = 'correct horse battery staple';

process.env.JWT_SECRET = testSecret;
process.env.JWT_EXPIRES_IN = '1h';

function createMemoryUserModel() {
  const users = new Map();

  return {
    users,
    async create({ email, passwordHash }) {
      if (users.has(email)) {
        const error = new Error('Duplicate user.');
        error.code = 11000;
        throw error;
      }

      const user = { _id: randomUUID(), email, passwordHash };
      users.set(email, user);
      return user;
    },
    findOne({ email }) {
      return { select: async () => users.get(email) || null };
    },
    findById(id) {
      const user = [...users.values()].find(item => item._id === id);
      return {
        select: async () => user ? { _id: user._id, email: user.email } : null
      };
    }
  };
}

async function startMemoryApi() {
  const UserModel = createMemoryUserModel();
  const comparedHashes = [];
  const passwordHasher = {
    hash: bcrypt.hash.bind(bcrypt),
    async compare(candidate, hash) {
      comparedHashes.push(hash);
      return bcrypt.compare(candidate, hash);
    }
  };
  const memoryApp = express();
  memoryApp.use(express.json());
  memoryApp.use('/api/auth', createAuthRouter({ UserModel, passwordHasher }));

  const server = memoryApp.listen(0);
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  return {
    UserModel,
    comparedHashes,
    server,
    baseUrl: `http://127.0.0.1:${server.address().port}`
  };
}

async function closeServer(server) {
  await new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  });
}

async function request(baseUrl, path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body) {
    headers['content-type'] = 'application/json';
  }
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }

  return fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
}

test('registration and login responses do not reveal account existence', async () => {
  const api = await startMemoryApi();

  try {
    const invalid = await request(api.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { email: 'not-an-email', password: 'short' }
    });
    assert.equal(invalid.status, 400);

    const registration = await request(api.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { email: '  STUDENT@EXAMPLE.COM  ', password }
    });
    const registrationBody = await registration.json();
    assert.equal(registration.status, 202);
    assert.deepEqual(registrationBody, {
      message: 'If registration was accepted, you can now sign in.'
    });
    assert.equal(api.UserModel.users.has('student@example.com'), true);

    const duplicate = await request(api.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { email: 'student@example.com', password }
    });
    assert.equal(duplicate.status, registration.status);
    assert.deepEqual(await duplicate.json(), registrationBody);

    const storedUser = api.UserModel.users.get('student@example.com');
    assert.ok(await bcrypt.compare(password, storedUser.passwordHash));
    assert.equal(JSON.stringify(registrationBody).includes('passwordHash'), false);
    assert.equal(JSON.stringify(registrationBody).includes(storedUser.passwordHash), false);

    const comparisonsBeforeUnknownLogin = api.comparedHashes.length;
    const unknownLogin = await request(api.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'missing@example.com', password }
    });
    const unknownLoginBody = await unknownLogin.json();
    assert.equal(unknownLogin.status, 401);
    assert.deepEqual(unknownLoginBody, {
      error: 'INVALID_CREDENTIALS',
      message: 'Email or password is incorrect.'
    });
    assert.equal(api.comparedHashes.length, comparisonsBeforeUnknownLogin + 1);
    assert.match(api.comparedHashes.at(-1), /^\$2[aby]\$12\$/);
    assert.notEqual(api.comparedHashes.at(-1), storedUser.passwordHash);

    const wrongPassword = await request(api.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'student@example.com', password: 'wrong password here' }
    });
    assert.equal(wrongPassword.status, unknownLogin.status);
    assert.deepEqual(await wrongPassword.json(), unknownLoginBody);
    assert.equal(api.comparedHashes.at(-1), storedUser.passwordHash);
  } finally {
    await closeServer(api.server);
  }
});

test('login issues a token and protects routes using the configured algorithm', async () => {
  const api = await startMemoryApi();

  try {
    await request(api.baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { email: 'protected@example.com', password }
    });

    const login = await request(api.baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'protected@example.com', password }
    });
    const loginBody = await login.json();
    assert.equal(login.status, 200);
    assert.equal(loginBody.user.email, 'protected@example.com');
    assert.equal('passwordHash' in loginBody.user, false);

    const noToken = await request(api.baseUrl, '/api/auth/me');
    assert.equal(noToken.status, 401);

    const invalidToken = await request(api.baseUrl, '/api/auth/me', {
      token: 'invalid.token.value'
    });
    assert.equal(invalidToken.status, 401);

    const wrongAlgorithmToken = jwt.sign(
      { sub: loginBody.user.id },
      testSecret,
      {
        algorithm: 'HS384',
        audience: JWT_AUDIENCE,
        expiresIn: '1h',
        issuer: JWT_ISSUER
      }
    );
    const wrongAlgorithm = await request(api.baseUrl, '/api/auth/me', {
      token: wrongAlgorithmToken
    });
    assert.equal(wrongAlgorithm.status, 401);

    const expiredToken = jwt.sign(
      { sub: loginBody.user.id },
      testSecret,
      {
        algorithm: JWT_ALGORITHM,
        audience: JWT_AUDIENCE,
        expiresIn: -1,
        issuer: JWT_ISSUER
      }
    );
    const expired = await request(api.baseUrl, '/api/auth/me', { token: expiredToken });
    assert.equal(expired.status, 401);

    const protectedResponse = await request(api.baseUrl, '/api/auth/me', {
      token: loginBody.token
    });
    const protectedBody = await protectedResponse.json();
    assert.equal(protectedResponse.status, 200);
    assert.equal(protectedBody.user.email, 'protected@example.com');
    assert.equal('passwordHash' in protectedBody.user, false);
  } finally {
    await closeServer(api.server);
  }
});

test('normalizes user emails and omits password hashes from serialization', () => {
  const user = new User({
    email: '  STUDENT@EXAMPLE.COM  ',
    passwordHash: 'not-a-real-hash'
  });

  assert.equal(user.email, 'student@example.com');
  assert.equal('passwordHash' in user.toJSON(), false);
  assert.equal('passwordHash' in user.toObject(), false);
});

test('Mongo-backed registration and login use the isolated test database', {
  skip: !testMongoUri && 'Set MONGODB_TEST_URI to an isolated test database.'
}, async () => {
  let integrationServer;

  try {
    try {
      await mongoose.connect(testMongoUri, { serverSelectionTimeoutMS: 10000 });
      await User.init();
    } catch (error) {
      await mongoose.disconnect().catch(() => {});
      const errorName = [
        'MongoNetworkError',
        'MongoServerError',
        'MongooseServerSelectionError'
      ].includes(error.name) ? error.name : 'TestSetupError';
      throw new Error(`Authentication integration setup failed (${errorName}).`);
    }

    integrationServer = app.listen(0);
    await new Promise((resolve, reject) => {
      integrationServer.once('listening', resolve);
      integrationServer.once('error', reject);
    });
    const integrationBaseUrl = `http://127.0.0.1:${integrationServer.address().port}`;

    const registration = await request(integrationBaseUrl, '/api/auth/register', {
      method: 'POST',
      body: { email: `  ${integrationEmail.toUpperCase()}  `, password }
    });
    const registrationBody = await registration.json();
    assert.equal(registration.status, 202);

    const duplicate = await request(integrationBaseUrl, '/api/auth/register', {
      method: 'POST',
      body: { email: integrationEmail, password }
    });
    assert.equal(duplicate.status, registration.status);
    assert.deepEqual(await duplicate.json(), registrationBody);

    const login = await request(integrationBaseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: integrationEmail, password }
    });
    const loginBody = await login.json();
    assert.equal(login.status, 200);

    const protectedResponse = await request(integrationBaseUrl, '/api/auth/me', {
      token: loginBody.token
    });
    assert.equal(protectedResponse.status, 200);
  } finally {
    if (mongoose.connection.readyState === 1) {
      await User.deleteOne({ email: integrationEmail }).catch(() => {});
    }

    if (integrationServer) {
      await closeServer(integrationServer);
    }

    await mongoose.disconnect().catch(() => {});
  }
});
