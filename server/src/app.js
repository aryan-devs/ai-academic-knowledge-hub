import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import authRouter from './routes/auth.js';
import documentsRouter from './routes/documents.js';

const app = express();

app.use(helmet());
app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' }));
app.use(express.json({ limit: '1mb' }));
app.use('/api/auth', authRouter);
app.use('/api/documents', documentsRouter);

app.get('/api/health', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'knowledge-hub-api',
    timestamp: new Date().toISOString()
  });
});

app.use((error, _req, res, _next) => {
  const status = error.status === 400 ? 400 : 500;
  const errorName = [
    'MongoServerError',
    'ValidationError',
    'JsonWebTokenError',
    'TokenExpiredError'
  ].includes(error.name) ? error.name : 'RequestError';

  console.error(`Request failed (${errorName}).`);
  res.status(status).json({
    error: status === 400 ? 'INVALID_REQUEST' : 'INTERNAL_SERVER_ERROR',
    message: status === 400 ? 'The request could not be processed.' : 'An unexpected error occurred.'
  });
});

app.use((req, res) => {
  res.status(404).json({
    error: 'NOT_FOUND',
    message: `Route ${req.method} ${req.originalUrl} was not found.`
  });
});

export default app;
