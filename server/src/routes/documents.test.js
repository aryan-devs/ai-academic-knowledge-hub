import 'dotenv/config';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import express from 'express';
import { mkdtemp, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { test } from 'node:test';
import {
  createPdfUploadMiddleware,
  hasPdfSignature,
  MAX_PDF_SIZE,
  validatePdfSignature
} from '../middleware/uploadPdf.js';
import { createDocumentsRouter } from './documents.js';
import {
  createPdfExtractor,
  extractPdfText,
  MAX_EXTRACTED_TEXT_BYTES,
  MAX_PDF_PAGES
} from '../services/pdfExtraction.js';
import {
  JWT_ALGORITHM,
  JWT_AUDIENCE,
  JWT_ISSUER
} from '../config/jwt.js';

process.env.JWT_SECRET = randomBytes(32).toString('hex');

function createPdf(pageText = ['First page text', 'Second page text']) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageText.map((_, index) => `${index + 3} 0 R`).join(' ')}] /Count ${pageText.length} >>`,
    ...pageText.map((_, index) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${pageText.length + 3} 0 R >> >> /Contents ${pageText.length + 4 + index} 0 R >>`),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...pageText.map(text => `<< /Length ${Buffer.byteLength(`BT /F1 12 Tf 72 720 Td (${text}) Tj ET`, 'ascii')} >>\nstream\nBT /F1 12 Tf 72 720 Td (${text}) Tj ET\nendstream`)
  ];
  const chunks = ['%PDF-1.4\n'];
  const offsets = [0];

  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(chunks.join(''), 'ascii'));
    chunks.push(`${index + 1} 0 obj\n${object}\nendobj\n`);
  });

  const xrefOffset = Buffer.byteLength(chunks.join(''), 'ascii');
  chunks.push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) {
    chunks.push(`${String(offset).padStart(10, '0')} 00000 n \n`);
  }
  chunks.push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);
  return Buffer.from(chunks.join(''), 'ascii');
}

function createMemoryDocumentModel({ failCreate = false, failDelete = false } = {}) {
  const documents = new Map();
  let shouldFailDelete = failDelete;

  return {
    documents,
    async create(values) {
      if (failCreate) {
        throw new Error('simulated database failure');
      }

      const document = {
        ...values,
        _id: new mongoose.Types.ObjectId(),
        createdAt: new Date(),
        updatedAt: new Date()
      };
      documents.set(document._id.toString(), document);
      return document;
    },
    async find({ uploadedBy }) {
      return [...documents.values()].filter(doc => doc.uploadedBy === uploadedBy);
    },
    findOne({ _id, uploadedBy }) {
      const document = documents.get(_id);
      return {
        select: async () => document?.uploadedBy === uploadedBy ? document : null
      };
    },
    async deleteOne({ _id, uploadedBy, storedFilename }) {
      if (shouldFailDelete) {
        shouldFailDelete = false;
        throw new Error('simulated database deletion failure');
      }

      const document = _id
        ? documents.get(_id.toString())
        : [...documents.values()].find(doc =>
          doc.uploadedBy === uploadedBy && doc.storedFilename === storedFilename
        );
      if (document && document.uploadedBy === uploadedBy) {
        documents.delete(document._id.toString());
        return { deletedCount: 1 };
      }
      return { deletedCount: 0 };
    }
  };
}

function createMemoryUserModel(userIds) {
  const users = new Set(userIds);
  return {
    users,
    async exists({ _id }) {
      return users.has(_id) ? { _id } : null;
    }
  };
}

async function startApi({
  failCreate = false,
  failDelete = false,
  unlinkFile = unlink
} = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'knowledge-hub-pdf-'));
  const ownerId = new mongoose.Types.ObjectId().toString();
  const otherUserId = new mongoose.Types.ObjectId().toString();
  const DocumentModel = createMemoryDocumentModel({ failCreate, failDelete });
  const UserModel = createMemoryUserModel([ownerId, otherUserId]);
  const app = express();
  app.use('/api/documents', createDocumentsRouter({
    DocumentModel,
    UserModel,
    uploadDirectory: directory,
    unlinkFile,
    uploadMiddleware: createPdfUploadMiddleware({ directory })
  }));
  app.use((error, _req, res, _next) => {
    res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
  });
  const server = app.listen(0);
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  return {
    DocumentModel,
    UserModel,
    directory,
    ownerId,
    otherUserId,
    server,
    baseUrl: `http://127.0.0.1:${server.address().port}`
  };
}

function bearerToken(userId) {
  return jwt.sign(
    { sub: userId },
    process.env.JWT_SECRET,
    {
      algorithm: JWT_ALGORITHM,
      audience: JWT_AUDIENCE,
      expiresIn: '1h',
      issuer: JWT_ISSUER
    }
  );
}

async function upload(
  baseUrl,
  token,
  content = createPdf(),
  filename = 'study.pdf',
  mimeType = 'application/pdf',
  { title = 'Study notes', subject = 'Biology' } = {}
) {
  const form = new FormData();
  form.append('file', new Blob([content], { type: mimeType }), filename);
  form.append('title', title);
  form.append('subject', subject);
  return fetch(`${baseUrl}/api/documents/upload`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: form
  });
}

async function closeApi(api) {
  await new Promise((resolve, reject) => {
    api.server.close(error => error ? reject(error) : resolve());
  });
  await rm(api.directory, { recursive: true, force: true });
}

test('PDF validation checks extension, MIME type, signature, and size limit', async () => {
  assert.equal(MAX_PDF_SIZE, 10 * 1024 * 1024);
  assert.equal(hasPdfSignature(Buffer.from('%PDF-1.7 content')), true);
  assert.equal(hasPdfSignature(Buffer.from('not a PDF')), false);
  assert.equal(hasPdfSignature(Buffer.concat([Buffer.alloc(500), Buffer.from('%PDF-')])), true);

  const api = await startApi();
  try {
    const invalidExtension = await upload(
      api.baseUrl,
      bearerToken(api.ownerId),
      createPdf(),
      'study.txt'
    );
    assert.equal(invalidExtension.status, 400);

    const invalidMimeType = await upload(
      api.baseUrl,
      bearerToken(api.ownerId),
      createPdf(),
      'study.pdf',
      'text/plain'
    );
    assert.equal(invalidMimeType.status, 400);

    const oversized = await upload(
      api.baseUrl,
      bearerToken(api.ownerId),
      Buffer.alloc(MAX_PDF_SIZE + 1)
    );
    assert.equal(oversized.status, 413);
    assert.deepEqual(await readdir(api.directory), []);

    const signaturePath = path.join(api.directory, 'invalid.pdf');
    await writeFile(signaturePath, 'not a PDF');
    await assert.rejects(validatePdfSignature(signaturePath), { name: 'PdfValidationError' });
    assert.deepEqual(await readdir(api.directory), ['invalid.pdf']);
  } finally {
    await closeApi(api);
  }
});

test('file deletion failures preserve retryable document state and report partial database failures', async () => {
  let failUnlink = true;
  const unlinkFailureApi = await startApi({
    unlinkFile: async filePath => {
      if (failUnlink) {
        failUnlink = false;
        const error = new Error('simulated unlink failure');
        error.code = 'EACCES';
        throw error;
      }
      return unlink(filePath);
    }
  });

  try {
    const uploaded = await upload(unlinkFailureApi.baseUrl, bearerToken(unlinkFailureApi.ownerId));
    const { document } = await uploaded.json();
    const failedDelete = await fetch(`${unlinkFailureApi.baseUrl}/api/documents/${document.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${bearerToken(unlinkFailureApi.ownerId)}` }
    });
    assert.equal(failedDelete.status, 500);
    assert.equal(unlinkFailureApi.DocumentModel.documents.size, 1);
    assert.equal((await readdir(unlinkFailureApi.directory)).length, 1);

    const retriedDelete = await fetch(`${unlinkFailureApi.baseUrl}/api/documents/${document.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${bearerToken(unlinkFailureApi.ownerId)}` }
    });
    assert.equal(retriedDelete.status, 204);
    assert.equal(unlinkFailureApi.DocumentModel.documents.size, 0);
    assert.deepEqual(await readdir(unlinkFailureApi.directory), []);
  } finally {
    await closeApi(unlinkFailureApi);
  }

  const databaseFailureApi = await startApi({ failDelete: true });
  try {
    const uploaded = await upload(databaseFailureApi.baseUrl, bearerToken(databaseFailureApi.ownerId));
    const { document } = await uploaded.json();
    const failedDelete = await fetch(`${databaseFailureApi.baseUrl}/api/documents/${document.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${bearerToken(databaseFailureApi.ownerId)}` }
    });
    assert.equal(failedDelete.status, 500);
    assert.deepEqual(await failedDelete.json(), {
      error: 'DELETE_PARTIALLY_COMPLETED',
      message: 'The file was removed but document cleanup did not finish. Retry deletion.'
    });
    assert.equal(databaseFailureApi.DocumentModel.documents.size, 1);
    assert.deepEqual(await readdir(databaseFailureApi.directory), []);

    const retriedDelete = await fetch(`${databaseFailureApi.baseUrl}/api/documents/${document.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${bearerToken(databaseFailureApi.ownerId)}` }
    });
    assert.equal(retriedDelete.status, 204);
    assert.equal(databaseFailureApi.DocumentModel.documents.size, 0);
  } finally {
    await closeApi(databaseFailureApi);
  }
});

test('PDF extraction preserves page numbers and rejects empty or invalid PDFs', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'knowledge-hub-extract-'));
  const inputPath = path.join(directory, `${randomUUID()}.pdf`);

  try {
    await writeFile(inputPath, createPdf());
    const result = await extractPdfText(inputPath);
    assert.equal(result.pageCount, 2);
    assert.deepEqual(result.extractedText, [
      { pageNumber: 1, text: 'First page text' },
      { pageNumber: 2, text: 'Second page text' }
    ]);

    await writeFile(inputPath, createPdf(['', '']));
    await assert.rejects(
      extractPdfText(inputPath),
      error => error.name === 'PdfExtractionError' && error.code === 'EMPTY_PDF'
    );

    await writeFile(inputPath, Buffer.from('%PDF- invalid'));
    await assert.rejects(
      extractPdfText(inputPath),
      error => error.name === 'PdfExtractionError' && error.code === 'PDF_EXTRACTION_FAILED'
    );

    await writeFile(inputPath, createPdf());
    await assert.rejects(
      extractPdfText(inputPath, { maxPages: 1 }),
      error => error.code === 'PDF_PAGE_LIMIT'
    );
    await assert.rejects(
      extractPdfText(inputPath, { maxTextBytes: 5 }),
      error => error.code === 'PDF_TEXT_LIMIT'
    );

    assert.equal(MAX_PDF_PAGES, 300);
    assert.equal(MAX_EXTRACTED_TEXT_BYTES, 2 * 1024 * 1024);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('PDF extraction enforces timeout and concurrent-worker limits', async () => {
  const hangingWorkerFactory = () => {
    const worker = new EventEmitter();
    worker.kill = () => {
      setImmediate(() => worker.emit('exit', 1));
      return true;
    };
    return worker;
  };
  const extractWithOneWorker = createPdfExtractor({
    maxConcurrent: 1,
    timeoutMs: 10,
    workerFactory: hangingWorkerFactory
  });
  const timedOut = extractWithOneWorker('unused.pdf');

  await assert.rejects(
    extractWithOneWorker('unused.pdf'),
    error => error.code === 'EXTRACTION_BUSY'
  );
  await assert.rejects(
    timedOut,
    error => error.code === 'EXTRACTION_TIMEOUT'
  );
});

test('document routes isolate ownership and never return stored filenames or paths', async () => {
  const api = await startApi();

  try {
    const noToken = await fetch(`${api.baseUrl}/api/documents`);
    assert.equal(noToken.status, 401);

    const response = await upload(api.baseUrl, bearerToken(api.ownerId));
    assert.equal(response.status, 201);
    const { document } = await response.json();
    assert.equal(document.pageCount, 2);
    assert.deepEqual(document.extractedText.map(page => page.pageNumber), [1, 2]);
    assert.equal('storedFilename' in document, false);
    assert.equal(JSON.stringify(document).includes(api.directory), false);

    const otherToken = bearerToken(api.otherUserId);
    const otherList = await fetch(`${api.baseUrl}/api/documents`, {
      headers: { authorization: `Bearer ${otherToken}` }
    });
    assert.deepEqual(await otherList.json(), { documents: [] });

    const otherRead = await fetch(`${api.baseUrl}/api/documents/${document.id}`, {
      headers: { authorization: `Bearer ${otherToken}` }
    });
    assert.equal(otherRead.status, 404);

    const otherDelete = await fetch(`${api.baseUrl}/api/documents/${document.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${otherToken}` }
    });
    assert.equal(otherDelete.status, 404);
    assert.equal(api.DocumentModel.documents.size, 1);

    const ownerRead = await fetch(`${api.baseUrl}/api/documents/${document.id}`, {
      headers: { authorization: `Bearer ${bearerToken(api.ownerId)}` }
    });
    assert.equal(ownerRead.status, 200);
    assert.equal('storedFilename' in (await ownerRead.json()).document, false);

    const ownerDelete = await fetch(`${api.baseUrl}/api/documents/${document.id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${bearerToken(api.ownerId)}` }
    });
    assert.equal(ownerDelete.status, 204);
    assert.equal(api.DocumentModel.documents.size, 0);
    assert.deepEqual(await readdir(api.directory), []);

    api.UserModel.users.delete(api.ownerId);
    const deletedUserHeaders = { authorization: `Bearer ${bearerToken(api.ownerId)}` };
    const deletedUserList = await fetch(`${api.baseUrl}/api/documents`, {
      headers: deletedUserHeaders
    });
    assert.equal(deletedUserList.status, 401);

    const deletedUserRead = await fetch(`${api.baseUrl}/api/documents/${document.id}`, {
      headers: deletedUserHeaders
    });
    assert.equal(deletedUserRead.status, 401);

    const deletedUserDelete = await fetch(`${api.baseUrl}/api/documents/${document.id}`, {
      method: 'DELETE',
      headers: deletedUserHeaders
    });
    assert.equal(deletedUserDelete.status, 401);

    const deletedUserUpload = await upload(api.baseUrl, bearerToken(api.ownerId));
    assert.equal(deletedUserUpload.status, 401);
    assert.deepEqual(await readdir(api.directory), []);
  } finally {
    await closeApi(api);
  }
});

test('invalid metadata, extraction errors, and failed saves remove uploaded files', async () => {
  const invalidApi = await startApi();
  try {
    const invalidMetadata = await upload(
      invalidApi.baseUrl,
      bearerToken(invalidApi.ownerId),
      createPdf(),
      'study.pdf',
      'application/pdf',
      { title: 'x'.repeat(201) }
    );
    assert.equal(invalidMetadata.status, 400);
    assert.deepEqual(await readdir(invalidApi.directory), []);

    const invalid = await upload(
      invalidApi.baseUrl,
      bearerToken(invalidApi.ownerId),
      Buffer.from('not a PDF')
    );
    assert.equal(invalid.status, 400);
    assert.equal(invalidApi.DocumentModel.documents.size, 0);
    assert.deepEqual(await readdir(invalidApi.directory), []);

    const extractionFailure = await upload(
      invalidApi.baseUrl,
      bearerToken(invalidApi.ownerId),
      Buffer.from('%PDF- invalid')
    );
    assert.equal(extractionFailure.status, 422);
    assert.equal(invalidApi.DocumentModel.documents.size, 0);
    assert.deepEqual(await readdir(invalidApi.directory), []);
  } finally {
    await closeApi(invalidApi);
  }

  const failingApi = await startApi({ failCreate: true });
  try {
    const response = await upload(failingApi.baseUrl, bearerToken(failingApi.ownerId));
    assert.equal(response.status, 500);
    assert.equal(failingApi.DocumentModel.documents.size, 0);
    assert.deepEqual(await readdir(failingApi.directory), []);
  } finally {
    await closeApi(failingApi);
  }
});
