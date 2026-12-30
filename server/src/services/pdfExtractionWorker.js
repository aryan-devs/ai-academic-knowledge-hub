import { readFile } from 'node:fs/promises';
import { PDFParse } from 'pdf-parse';

const [filePath, maxPages, maxTextBytes] = process.argv.slice(2);

async function extract() {
  const buffer = await readFile(filePath);
  const parser = new PDFParse({ data: buffer, verbosity: 0 });

  try {
    const info = await parser.getInfo();
    if (info.total > Number(maxPages)) {
      return { ok: false, code: 'PDF_PAGE_LIMIT' };
    }

    const result = await parser.getText();
    const pages = result.pages.map(page => ({
      pageNumber: page.num,
      text: page.text.trim()
    }));
    const extractedTextBytes = pages.reduce(
      (total, page) => total + Buffer.byteLength(page.text, 'utf8'),
      0
    );

    if (extractedTextBytes > Number(maxTextBytes)) {
      return { ok: false, code: 'PDF_TEXT_LIMIT' };
    }

    if (pages.length === 0 || !pages.some(page => page.text.length > 0)) {
      return { ok: false, code: 'EMPTY_PDF' };
    }

    return {
      ok: true,
      result: {
        pageCount: result.total,
        extractedText: pages
      }
    };
  } finally {
    await parser.destroy();
  }
}

const response = await extract().catch(() => ({
  ok: false,
  code: 'PDF_EXTRACTION_FAILED'
}));
process.send(response, () => process.disconnect());
