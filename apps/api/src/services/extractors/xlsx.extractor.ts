import * as XLSX from 'xlsx';
import type { TextExtractor, ExtractedText } from './types.js';
import { CorruptedFileError, NoTextLayerError } from './types.js';

export class XlsxExtractor implements TextExtractor {
  readonly supportedMimeTypes = [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel',
  ] as const;

  extract(buffer: Buffer): Promise<ExtractedText> {
    // Un fichier XLSX est un ZIP. Les 4 premiers octets doivent être PK\x03\x04 (0x50 0x4B 0x03 0x04).
    // Cela évite que SheetJS parse du texte brut comme un CSV par erreur.
    if (
      buffer.length < 4 ||
      buffer[0] !== 0x50 ||
      buffer[1] !== 0x4b ||
      buffer[2] !== 0x03 ||
      buffer[3] !== 0x04
    ) {
      return Promise.reject(new CorruptedFileError('Failed to parse XLSX: invalid ZIP signature'));
    }

    let workbook: XLSX.WorkBook;
    try {
      workbook = XLSX.read(buffer, { type: 'buffer' });
    } catch (error: unknown) {
      return Promise.reject(new CorruptedFileError('Failed to parse XLSX', { cause: error }));
    }

    const parts: string[] = [];
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet) continue;
      const csv = XLSX.utils.sheet_to_csv(sheet);
      if (csv.trim().length > 0) {
        parts.push(`## Sheet: ${sheetName}\n${csv}`);
      }
    }

    const text = parts.join('\n\n').trim();
    if (text.length === 0) {
      return Promise.reject(new NoTextLayerError());
    }

    return Promise.resolve({ text, metadata: { sheetCount: workbook.SheetNames.length } });
  }
}
