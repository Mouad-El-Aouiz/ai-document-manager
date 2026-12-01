import { describe, expect, it } from 'vitest';
import { ExtractorRegistry } from '../registry.js';
import { UnsupportedMimeError, NoTextLayerError, CorruptedFileError } from '../types.js';

describe('ExtractorRegistry', () => {
  const registry = new ExtractorRegistry();

  it('routes PDF to PdfExtractor', () => {
    const ex = registry.get('application/pdf');
    expect(ex.constructor.name).toBe('PdfExtractor');
  });

  it('routes DOCX to DocxExtractor', () => {
    const ex = registry.get(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(ex.constructor.name).toBe('DocxExtractor');
  });

  it('routes XLSX to XlsxExtractor', () => {
    const ex = registry.get('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(ex.constructor.name).toBe('XlsxExtractor');
  });

  it('routes TXT/MD/CSV to PlainTextExtractor', () => {
    expect(registry.get('text/plain').constructor.name).toBe('PlainTextExtractor');
    expect(registry.get('text/markdown').constructor.name).toBe('PlainTextExtractor');
    expect(registry.get('text/csv').constructor.name).toBe('PlainTextExtractor');
  });

  it('throws UnsupportedMimeError for unknown MIME', () => {
    expect(() => registry.get('application/x-msdownload')).toThrow(UnsupportedMimeError);
  });
});

describe('PlainTextExtractor', () => {
  const registry = new ExtractorRegistry();

  it('extracts text from a buffer', async () => {
    const ex = registry.get('text/plain');
    const result = await ex.extract(Buffer.from('Hello, world!'), 'text/plain');
    expect(result.text).toBe('Hello, world!');
  });

  it('throws NoTextLayerError on empty buffer', async () => {
    const ex = registry.get('text/plain');
    await expect(ex.extract(Buffer.from('   \n\n  '), 'text/plain')).rejects.toThrow(
      NoTextLayerError,
    );
  });
});

describe('PdfExtractor', () => {
  const registry = new ExtractorRegistry();

  it('throws CorruptedFileError on invalid PDF', async () => {
    const ex = registry.get('application/pdf');
    await expect(ex.extract(Buffer.from('this is not a pdf'), 'application/pdf')).rejects.toThrow(
      CorruptedFileError,
    );
  });
});

describe('DocxExtractor', () => {
  const registry = new ExtractorRegistry();

  it('throws CorruptedFileError on invalid DOCX', async () => {
    const ex = registry.get(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    await expect(
      ex.extract(
        Buffer.from('not a docx'),
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ),
    ).rejects.toThrow(CorruptedFileError);
  });
});

describe('XlsxExtractor', () => {
  const registry = new ExtractorRegistry();

  it('extracts text from a valid XLSX', async () => {
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Name', 'Age'],
      ['Alice', 30],
      ['Bob', 25],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'People');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const ex = registry.get('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const result = await ex.extract(
      buffer,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(result.text).toContain('Alice');
    expect(result.text).toContain('Bob');
    expect(result.text).toContain('## Sheet: People');
  });

  it('throws CorruptedFileError on invalid XLSX', async () => {
    const ex = registry.get('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    await expect(
      ex.extract(
        Buffer.from('not an xlsx'),
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ),
    ).rejects.toThrow(CorruptedFileError);
  });
});
