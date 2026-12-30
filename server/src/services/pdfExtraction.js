import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const MAX_PDF_PAGES = 300;
export const MAX_EXTRACTED_TEXT_BYTES = 2 * 1024 * 1024;
export const PDF_EXTRACTION_TIMEOUT_MS = 15000;
export const MAX_CONCURRENT_EXTRACTIONS = 2;

export class PdfExtractionError extends Error {
  constructor(code = 'PDF_EXTRACTION_FAILED') {
    super('The PDF text could not be extracted.');
    this.name = 'PdfExtractionError';
    this.code = code;
  }
}

function createWorker(filePath, { maxPages, maxTextBytes }) {
  return fork(
    fileURLToPath(new URL('./pdfExtractionWorker.js', import.meta.url)),
    [filePath, String(maxPages), String(maxTextBytes)],
    {
      execArgv: ['--max-old-space-size=128'],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP
      }
    }
  );
}

export function createPdfExtractor({
  maxConcurrent = MAX_CONCURRENT_EXTRACTIONS,
  timeoutMs = PDF_EXTRACTION_TIMEOUT_MS,
  workerFactory = createWorker
} = {}) {
  let activeExtractions = 0;

  return function extractPdfText(filePath, {
    maxPages = MAX_PDF_PAGES,
    maxTextBytes = MAX_EXTRACTED_TEXT_BYTES
  } = {}) {
    if (activeExtractions >= maxConcurrent) {
      return Promise.reject(new PdfExtractionError('EXTRACTION_BUSY'));
    }

    activeExtractions += 1;

    return new Promise((resolve, reject) => {
      let worker;
      let timer;
      let finished = false;
      let result;
      let terminationError;

      const finish = (error, value) => {
        if (finished) {
          return;
        }
        finished = true;
        clearTimeout(timer);
        if (error) {
          reject(error);
        } else {
          resolve(value);
        }
      };

      const stopWithError = error => {
        if (terminationError) {
          return;
        }
        terminationError = error;
        try {
          worker.kill();
        } catch {
          finish(error);
        }
      };

      try {
        worker = workerFactory(filePath, { maxPages, maxTextBytes });
      } catch {
        finish(new PdfExtractionError());
        return;
      }

      worker.once('message', message => {
        if (!message || !message.ok) {
          const code = message?.code || 'PDF_EXTRACTION_FAILED';
          stopWithError(new PdfExtractionError(code));
          return;
        }
        result = message.result;
      });

      worker.once('error', () => {
        stopWithError(new PdfExtractionError());
      });

      worker.once('exit', code => {
        if (terminationError) {
          finish(terminationError);
        } else if (code === 0 && result) {
          finish(null, result);
        } else {
          finish(new PdfExtractionError());
        }
      });

      timer = setTimeout(() => {
        stopWithError(new PdfExtractionError('EXTRACTION_TIMEOUT'));
      }, timeoutMs);
    }).finally(() => {
      activeExtractions -= 1;
    });
  };
}

export const extractPdfText = createPdfExtractor();
