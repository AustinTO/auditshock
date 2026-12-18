/**
 * Deterministic, zero-dependency XLSX (OOXML) parser built on native Web APIs
 * (DecompressionStream('deflate-raw')) with strict zip-bomb and cell-count caps.
 */

export const MAX_XLSX_ENTRIES = 200;
export const MAX_XLSX_UNCOMPRESSED_BYTES = 25 * 1024 * 1024;
export const MAX_XLSX_CELLS = 50_000;
export const MAX_XLSX_ROWS = 10_000;

export interface ParsedXlsxSheet {
  sheetNames: string[];
  sheetName: string;
  rows: string[][];
}

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset]! | (bytes[offset + 1]! << 8);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  );
}

function parseZipDirectory(bytes: Uint8Array): Map<string, ZipEntry> {
  if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error('Invalid XLSX archive signature');
  }
  // Locate End of Central Directory (signature 0x06054b50) within last 65 KiB.
  const searchStart = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= searchStart; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error('Malformed XLSX ZIP directory');

  const entryCount = readUint16LE(bytes, eocdOffset + 10);
  if (entryCount > MAX_XLSX_ENTRIES) {
    throw new Error(`XLSX archive exceeds ${MAX_XLSX_ENTRIES} entry safety limit`);
  }

  const cdSize = readUint32LE(bytes, eocdOffset + 12);
  const cdOffset = readUint32LE(bytes, eocdOffset + 16);
  if (cdOffset + cdSize > bytes.length) {
    throw new Error('Malformed XLSX central directory bounds');
  }

  const decoder = new TextDecoder('utf-8');
  const entries = new Map<string, ZipEntry>();
  let totalDeclaredUncompressed = 0;
  let cursor = cdOffset;

  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > bytes.length || readUint32LE(bytes, cursor) !== 0x02014b50) {
      throw new Error('Malformed XLSX central directory entry');
    }
    const method = readUint16LE(bytes, cursor + 10);
    const compressedSize = readUint32LE(bytes, cursor + 20);
    const uncompressedSize = readUint32LE(bytes, cursor + 24);
    const nameLen = readUint16LE(bytes, cursor + 28);
    const extraLen = readUint16LE(bytes, cursor + 30);
    const commentLen = readUint16LE(bytes, cursor + 32);
    const localHeaderOffset = readUint32LE(bytes, cursor + 42);

    totalDeclaredUncompressed += uncompressedSize;
    if (totalDeclaredUncompressed > MAX_XLSX_UNCOMPRESSED_BYTES) {
      throw new Error('XLSX archive exceeds maximum decompressed size safety limit');
    }

    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    entries.set(name, { name, method, compressedSize, uncompressedSize, localHeaderOffset });
    cursor += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

async function inflateBounded(
  compressed: Uint8Array,
  remainingBudget: number
): Promise<Uint8Array> {
  const stream = new Blob([compressed]).stream().pipeThrough(
    new DecompressionStream('deflate-raw' as CompressionFormat)
  );
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > remainingBudget) {
      await reader.cancel();
      throw new Error('XLSX archive exceeds maximum decompressed size safety limit');
    }
    chunks.push(value);
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function readZipEntryText(
  bytes: Uint8Array,
  entry: ZipEntry,
  budget: { remaining: number }
): Promise<string> {
  const offset = entry.localHeaderOffset;
  if (offset + 30 > bytes.length || readUint32LE(bytes, offset) !== 0x04034b50) {
    throw new Error(`Malformed XLSX local header for ${entry.name}`);
  }
  const nameLen = readUint16LE(bytes, offset + 26);
  const extraLen = readUint16LE(bytes, offset + 28);
  const dataStart = offset + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.length) {
    throw new Error(`Truncated XLSX entry: ${entry.name}`);
  }

  const raw = bytes.subarray(dataStart, dataEnd);
  let extracted: Uint8Array;
  if (entry.method === 0) {
    if (raw.byteLength > budget.remaining) {
      throw new Error('XLSX archive exceeds maximum decompressed size safety limit');
    }
    extracted = raw;
  } else if (entry.method === 8) {
    extracted = await inflateBounded(raw, budget.remaining);
  } else {
    throw new Error(`Unsupported XLSX compression method: ${entry.method}`);
  }

  budget.remaining -= extracted.byteLength;
  return new TextDecoder('utf-8').decode(extracted);
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

function getAttr(tagAttrs: string, name: string): string | undefined {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
  const match = re.exec(tagAttrs);
  if (!match) return undefined;
  return decodeXmlEntities(match[1] ?? match[2] ?? '');
}

function columnLettersToIndex(letters: string): number {
  let index = 0;
  for (let i = 0; i < letters.length; i++) {
    index = index * 26 + (letters.charCodeAt(i) - 64);
  }
  return index - 1;
}

function excelSerialToIsoDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2958465) return null;
  // Excel 1900 epoch (adjusting for Lotus 1-2-3 leap-year bug where serial 60 = 1900-02-29).
  const wholeDays = Math.floor(serial);
  const adjustedDays = wholeDays > 60 ? wholeDays - 1 : wholeDays;
  const epochMs = Date.UTC(1899, 11, 31) + adjustedDays * 86400000;
  const date = new Date(epochMs);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

function isBuiltInDateNumFmt(numFmtId: number): boolean {
  return (numFmtId >= 14 && numFmtId <= 22) || (numFmtId >= 45 && numFmtId <= 47);
}

function looksLikeDateFormatCode(formatCode: string): boolean {
  const cleaned = formatCode.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').toLowerCase();
  return /[ymd]/.test(cleaned) && !/[#0]/.test(cleaned.replace(/[hms]\.?0*/g, ''));
}

function parseDateStyleIndices(stylesXml: string): Set<number> {
  const customDateFmtIds = new Set<number>();
  const numFmtRe = /<numFmt\b([^>]*)\/?>/g;
  let match: RegExpExecArray | null;
  while ((match = numFmtRe.exec(stylesXml)) !== null) {
    const idStr = getAttr(match[1]!, 'numFmtId');
    const code = getAttr(match[1]!, 'formatCode');
    if (idStr && code) {
      const idNum = Number.parseInt(idStr, 10);
      if (Number.isFinite(idNum) && looksLikeDateFormatCode(code)) {
        customDateFmtIds.add(idNum);
      }
    }
  }

  const dateStyles = new Set<number>();
  const cellXfsMatch = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml);
  if (!cellXfsMatch) return dateStyles;

  const xfRe = /<xf\b([^>]*)(?:\/>|>[\s\S]*?<\/xf>)/g;
  let xfIndex = 0;
  while ((match = xfRe.exec(cellXfsMatch[1]!)) !== null) {
    const numFmtId = Number.parseInt(getAttr(match[1]!, 'numFmtId') ?? '', 10);
    if (Number.isFinite(numFmtId) && (isBuiltInDateNumFmt(numFmtId) || customDateFmtIds.has(numFmtId))) {
      dateStyles.add(xfIndex);
    }
    xfIndex++;
  }
  return dateStyles;
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRe.exec(xml)) !== null) {
    const inner = siMatch[1]!;
    const parts: string[] = [];
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tRe.exec(inner)) !== null) {
      parts.push(decodeXmlEntities(tMatch[1]!));
    }
    strings.push(parts.join(''));
  }
  return strings;
}

function resolveWorkbookSheets(workbookXml: string, relsXml: string | null): Array<{ name: string; target: string }> {
  const relMap = new Map<string, string>();
  if (relsXml) {
    const relRe = /<Relationship\b([^>]*)\/?>/g;
    let relMatch: RegExpExecArray | null;
    while ((relMatch = relRe.exec(relsXml)) !== null) {
      const id = getAttr(relMatch[1]!, 'Id');
      const target = getAttr(relMatch[1]!, 'Target');
      if (id && target) {
        const normalized = target.startsWith('/')
          ? target.slice(1)
          : target.startsWith('xl/')
            ? target
            : `xl/${target.replace(/^\.\//, '')}`;
        relMap.set(id, normalized);
      }
    }
  }

  const sheets: Array<{ name: string; target: string }> = [];
  const sheetRe = /<sheet\b([^>]*)\/?>/g;
  let match: RegExpExecArray | null;
  let fallbackIndex = 1;
  while ((match = sheetRe.exec(workbookXml)) !== null) {
    const name = getAttr(match[1]!, 'name') ?? `Sheet${fallbackIndex}`;
    const rId = getAttr(match[1]!, 'r:id') ?? getAttr(match[1]!, 'id');
    const target = (rId && relMap.get(rId)) || `xl/worksheets/sheet${fallbackIndex}.xml`;
    sheets.push({ name, target });
    fallbackIndex++;
  }
  return sheets;
}

function parseWorksheetRows(
  sheetXml: string,
  sharedStrings: string[],
  dateStyles: Set<number>
): string[][] {
  const rows: string[][] = [];
  let totalCells = 0;

  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;

  while ((rowMatch = rowRe.exec(sheetXml)) !== null) {
    if (rows.length >= MAX_XLSX_ROWS) {
      throw new Error(`XLSX worksheet exceeds maximum ${MAX_XLSX_ROWS} row safety limit`);
    }
    const rowContent = rowMatch[1]!;
    const cells: string[] = [];
    let nextImplicitCol = 0;

    const cellRe = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch: RegExpExecArray | null;

    while ((cellMatch = cellRe.exec(rowContent)) !== null) {
      totalCells++;
      if (totalCells > MAX_XLSX_CELLS) {
        throw new Error(`XLSX worksheet exceeds maximum ${MAX_XLSX_CELLS} cell safety limit`);
      }

      const attrs = cellMatch[1]!;
      const body = cellMatch[2] ?? '';
      const ref = getAttr(attrs, 'r');
      let colIndex = nextImplicitCol;
      if (ref) {
        const colLetters = /^([A-Z]+)/i.exec(ref)?.[1]?.toUpperCase();
        if (colLetters) colIndex = columnLettersToIndex(colLetters);
      }
      nextImplicitCol = colIndex + 1;

      const cellType = getAttr(attrs, 't');
      const styleAttr = getAttr(attrs, 's');
      const styleIdx = styleAttr !== undefined ? Number.parseInt(styleAttr, 10) : -1;

      let value = '';
      if (cellType === 'inlineStr') {
        const parts: string[] = [];
        const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
        let tMatch: RegExpExecArray | null;
        while ((tMatch = tRe.exec(body)) !== null) {
          parts.push(decodeXmlEntities(tMatch[1]!));
        }
        value = parts.join('');
      } else {
        const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
        const rawVal = vMatch ? decodeXmlEntities(vMatch[1]!) : '';
        if (cellType === 's') {
          const idx = Number.parseInt(rawVal, 10);
          value = Number.isFinite(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx]! : '';
        } else if (cellType === 'b') {
          value = rawVal === '1' ? 'TRUE' : 'FALSE';
        } else if (cellType === 'str' || cellType === 'e') {
          value = rawVal;
        } else if (rawVal && dateStyles.has(styleIdx)) {
          const serial = Number(rawVal);
          value = excelSerialToIsoDate(serial) ?? rawVal;
        } else {
          value = rawVal;
        }
      }

      while (cells.length <= colIndex) cells.push('');
      cells[colIndex] = value;
    }

    rows.push(cells);
  }

  return rows;
}

export async function parseXlsxWorkbook(
  bytes: Uint8Array,
  requestedSheetName?: string
): Promise<ParsedXlsxSheet> {
  const entries = parseZipDirectory(bytes);
  const budget = { remaining: MAX_XLSX_UNCOMPRESSED_BYTES };

  const workbookEntry = entries.get('xl/workbook.xml');
  if (!workbookEntry) throw new Error('Invalid XLSX: missing xl/workbook.xml');

  const workbookXml = await readZipEntryText(bytes, workbookEntry, budget);
  const relsEntry = entries.get('xl/_rels/workbook.xml.rels');
  const relsXml = relsEntry ? await readZipEntryText(bytes, relsEntry, budget) : null;
  const sheets = resolveWorkbookSheets(workbookXml, relsXml);
  if (!sheets.length) throw new Error('XLSX workbook contains no worksheets');

  const chosen = requestedSheetName
    ? sheets.find((s) => s.name === requestedSheetName)
    : sheets[0]!;
  if (!chosen) throw new Error(`Requested worksheet not found: ${requestedSheetName}`);

  const sheetEntry = entries.get(chosen.target);
  if (!sheetEntry) throw new Error(`Missing worksheet XML: ${chosen.target}`);

  const sharedStringsEntry = entries.get('xl/sharedStrings.xml');
  const sharedStrings = sharedStringsEntry
    ? parseSharedStrings(await readZipEntryText(bytes, sharedStringsEntry, budget))
    : [];

  const stylesEntry = entries.get('xl/styles.xml');
  const dateStyles = stylesEntry
    ? parseDateStyleIndices(await readZipEntryText(bytes, stylesEntry, budget))
    : new Set<number>();

  const sheetXml = await readZipEntryText(bytes, sheetEntry, budget);
  const rows = parseWorksheetRows(sheetXml, sharedStrings, dateStyles);

  return {
    sheetNames: sheets.map((s) => s.name),
    sheetName: chosen.name,
    rows,
  };
}
