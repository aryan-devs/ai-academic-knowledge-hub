import { mkdir, open } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import multer from 'multer';

const serverDirectory = fileURLToPath(new URL('../../', import.meta.url));
export const UPLOAD_DIRECTORY = path.join(serverDirectory, 'uploads');
export const MAX_PDF_SIZE = 10 * 1024 * 1024;

const PDF_SIGNATURE = Buffer.from('%PDF-');
const STORED_FILENAME_PATTERN = /^[0-9a-f-]{36}\.pdf$/i;

export class PdfValidationError extends Error {
  constructor(message = 'The uploaded file is not a valid PDF.') {
    super(message);
    this.name = 'PdfValidationError';
  }
}

function validatePdfMetadata(file) {
  const extension = path.extname(file.originalname || '').toLowerCase();
  const mimeType = (file.mimetype || '').split(';')[0].trim().toLowerCase();

  if (extension !== '.pdf' || mimeType !== 'application/pdf') {
    throw new PdfValidationError();
  }
}

export function hasPdfSignature(buffer) {
  return buffer.subarray(0, 1024).includes(PDF_SIGNATURE);
}

export async function validatePdfSignature(filePath) {
  const handle = await open(filePath, 'r');
  const header = Buffer.alloc(1024);

  try {
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (!hasPdfSignature(header.subarray(0, bytesRead))) {
      throw new PdfValidationError();
    }
  } finally {
    await handle.close();
  }
}

export function resolveStoredFilePath(filename, directory = UPLOAD_DIRECTORY) {
  if (
    typeof filename !== 'string' ||
    !STORED_FILENAME_PATTERN.test(filename) ||
    path.basename(filename) !== filename
  ) {
    throw new Error('Stored document filename is invalid.');
  }

  return path.join(directory, filename);
}

export function createPdfUploadMiddleware({ directory = UPLOAD_DIRECTORY } = {}) {
  const storage = multer.diskStorage({
    destination(_req, _file, callback) {
      mkdir(directory, { recursive: true }).then(
        () => callback(null, directory),
        error => callback(error)
      );
    },
    filename(_req, _file, callback) {
      callback(null, `${randomUUID()}.pdf`);
    }
  });

  const upload = multer({
    storage,
    limits: {
      fileSize: MAX_PDF_SIZE,
      files: 1,
      fields: 2,
      fieldSize: 1024,
      fieldNameSize: 100,
      parts: 3
    },
    fileFilter(_req, file, callback) {
      try {
        validatePdfMetadata(file);
        callback(null, true);
      } catch (error) {
        callback(error);
      }
    }
  }).single('file');

  return (req, res, next) => {
    upload(req, res, error => {
      if (!error) {
        return next();
      }

      if (error instanceof PdfValidationError) {
        console.warn('PDF upload rejected (invalid extension or MIME type).');
        return res.status(400).json({
          error: 'INVALID_PDF',
          message: 'Upload a PDF file using the file field.'
        });
      }

      if (error instanceof multer.MulterError) {
        const tooLarge = error.code === 'LIMIT_FILE_SIZE';
        console.warn(`PDF upload rejected (${tooLarge ? 'size limit' : 'upload limit'}).`);
        return res.status(tooLarge ? 413 : 400).json({
          error: tooLarge ? 'FILE_TOO_LARGE' : 'INVALID_UPLOAD',
          message: tooLarge
            ? 'PDF files must be 10 MB or smaller.'
            : 'The PDF upload could not be processed.'
        });
      }

      return next(error);
    });
  };
}

export const pdfUpload = createPdfUploadMiddleware();
