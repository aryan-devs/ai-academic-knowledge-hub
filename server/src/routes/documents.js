import { Router } from 'express';
import mongoose from 'mongoose';
import { unlink } from 'node:fs/promises';
import Document from '../models/Document.js';
import User from '../models/User.js';
import { authenticateToken } from '../middleware/auth.js';
import {
  pdfUpload,
  resolveStoredFilePath,
  UPLOAD_DIRECTORY,
  validatePdfSignature,
  PdfValidationError
} from '../middleware/uploadPdf.js';
import { extractPdfText, PdfExtractionError } from '../services/pdfExtraction.js';

function publicDocument(document, includeText = false) {
  const response = {
    id: document._id.toString(),
    title: document.title,
    originalName: document.originalName,
    subject: document.subject,
    fileSize: document.fileSize,
    pageCount: document.pageCount,
    processingStatus: document.processingStatus,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt
  };

  if (includeText) {
    response.extractedText = document.extractedText.map(page => ({
      pageNumber: page.pageNumber,
      text: page.text
    }));
  }

  return response;
}

function requestError(res, status, error, message) {
  return res.status(status).json({ error, message });
}

async function removeFile(filePath, unlinkFile = unlink) {
  try {
    await unlinkFile(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
  }
}

function requireExistingUser(UserModel) {
  return async (req, res, next) => {
    try {
      const user = await UserModel.exists({ _id: req.auth.userId });
      if (!user) {
        return requestError(res, 401, 'UNAUTHORIZED', 'A valid bearer token is required.');
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

export function createDocumentsRouter({
  DocumentModel = Document,
  UserModel = User,
  uploadMiddleware = pdfUpload,
  uploadDirectory = UPLOAD_DIRECTORY,
  unlinkFile = unlink
} = {}) {
  const documentsRouter = Router();
  const existingUser = requireExistingUser(UserModel);

  documentsRouter.post('/upload', authenticateToken, existingUser, uploadMiddleware, async (req, res, next) => {
    const file = req.file;
    if (!file) {
      return requestError(res, 400, 'FILE_REQUIRED', 'Choose a PDF file to upload.');
    }

    const title = typeof req.body.title === 'string'
      ? req.body.title.trim()
      : pathlessTitle(file.originalname);
    const subject = typeof req.body.subject === 'string' ? req.body.subject.trim() : '';

    if (!title || title.length > 200 || subject.length > 120) {
      try {
        await removeFile(file.path, unlinkFile);
      } catch {
        console.error('PDF upload cleanup failed (FileSystemError).');
      }
      return requestError(res, 400, 'INVALID_METADATA', 'Provide a title and a subject within the allowed lengths.');
    }

    let savedDocument;
    try {
      await validatePdfSignature(file.path);
      const { pageCount, extractedText } = await extractPdfText(file.path);
      const originalName = file.originalname.replace(/\\/g, '/').split('/').pop().slice(0, 255);
      savedDocument = await DocumentModel.create({
        title,
        originalName,
        storedFilename: file.filename,
        subject,
        uploadedBy: req.auth.userId,
        fileSize: file.size,
        pageCount,
        processingStatus: 'completed',
        extractedText
      });

      return res.status(201).json({ document: publicDocument(savedDocument, true) });
    } catch (error) {
      if (savedDocument) {
        try {
          await DocumentModel.deleteOne({
            _id: savedDocument._id,
            uploadedBy: req.auth.userId
          });
        } catch {
          console.error('Incomplete document cleanup failed (DatabaseError).');
        }
      }

      try {
        await removeFile(file.path, unlinkFile);
      } catch {
        console.error('PDF upload cleanup failed (FileSystemError).');
      }

      if (error instanceof PdfValidationError) {
        return requestError(res, 400, 'INVALID_PDF', 'The uploaded file is not a valid PDF.');
      }

      if (error instanceof PdfExtractionError) {
        if (error.code === 'EXTRACTION_BUSY') {
          return requestError(res, 429, 'PDF_EXTRACTION_BUSY', 'PDF processing is temporarily busy. Try again shortly.');
        }

        if (error.code === 'PDF_PAGE_LIMIT' || error.code === 'PDF_TEXT_LIMIT') {
          return requestError(res, 413, 'PDF_LIMIT_EXCEEDED', 'The PDF exceeds the processing limits.');
        }

        if (error.code === 'EXTRACTION_TIMEOUT') {
          return requestError(res, 408, 'PDF_EXTRACTION_TIMEOUT', 'PDF processing took too long.');
        }

        const empty = error.code === 'EMPTY_PDF';
        return requestError(
          res,
          422,
          empty ? 'EMPTY_PDF' : 'PDF_EXTRACTION_FAILED',
          empty ? 'The PDF does not contain extractable text.' : 'The PDF text could not be extracted.'
        );
      }

      return next(error);
    }
  });

  documentsRouter.get('/', authenticateToken, existingUser, async (req, res, next) => {
    try {
      const documents = await DocumentModel.find({ uploadedBy: req.auth.userId });
      documents.sort((left, right) => right.createdAt - left.createdAt);
      return res.status(200).json({
        documents: documents.map(document => publicDocument(document))
      });
    } catch (error) {
      return next(error);
    }
  });

  documentsRouter.get('/:id', authenticateToken, existingUser, async (req, res, next) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return requestError(res, 404, 'DOCUMENT_NOT_FOUND', 'The document was not found.');
    }

    try {
      const document = await DocumentModel.findOne({
        _id: req.params.id,
        uploadedBy: req.auth.userId
      }).select('+storedFilename');

      if (!document) {
        return requestError(res, 404, 'DOCUMENT_NOT_FOUND', 'The document was not found.');
      }

      return res.status(200).json({ document: publicDocument(document, true) });
    } catch (error) {
      return next(error);
    }
  });

  documentsRouter.delete('/:id', authenticateToken, existingUser, async (req, res, next) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return requestError(res, 404, 'DOCUMENT_NOT_FOUND', 'The document was not found.');
    }

    try {
      const document = await DocumentModel.findOne({
        _id: req.params.id,
        uploadedBy: req.auth.userId
      }).select('+storedFilename');

      if (!document) {
        return requestError(res, 404, 'DOCUMENT_NOT_FOUND', 'The document was not found.');
      }

      const storedPath = resolveStoredFilePath(document.storedFilename, uploadDirectory);
      try {
        await removeFile(storedPath, unlinkFile);
      } catch (error) {
        console.error('Document file removal failed; its database record was preserved.');
        return next(error);
      }

      try {
        await DocumentModel.deleteOne({
          _id: document._id,
          uploadedBy: req.auth.userId
        });
      } catch {
        console.error('Document file was removed but its database record remains.');
        return requestError(
          res,
          500,
          'DELETE_PARTIALLY_COMPLETED',
          'The file was removed but document cleanup did not finish. Retry deletion.'
        );
      }

      return res.status(204).end();
    } catch (error) {
      console.error('Document deletion failed (database or stored-file error).');
      return next(error);
    }
  });

  return documentsRouter;
}

function pathlessTitle(originalName) {
  return originalName.replace(/\\/g, '/').split('/').pop().replace(/\.pdf$/i, '').trim();
}

export default createDocumentsRouter();
