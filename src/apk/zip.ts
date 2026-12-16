import { open, type FileHandle } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';

/**
 * Just enough of a ZIP reader to pull one entry out of an APK.
 *
 * It reads the central directory from the end of the file and then only the bytes of
 * the requested entry, so a large APK is never loaded into memory as a whole.
 */

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_MIN_SIZE = 22;
/** The end record is followed by a comment of at most 65535 bytes. */
const EOCD_SEARCH_SIZE = EOCD_MIN_SIZE + 0xffff;
/** Larger manifests do not exist in practice; refuse anything absurd. */
const MAX_ENTRY_SIZE = 32 * 1024 * 1024;

const METHOD_STORED = 0;
const METHOD_DEFLATED = 8;

export class ZipFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipFormatError';
  }
}

interface CentralEntry {
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

/** Reads one entry of a ZIP file; returns `undefined` when there is no such entry. */
export async function readZipEntry(filePath: string, entryName: string): Promise<Buffer | undefined> {
  const file = await open(filePath, 'r');
  try {
    const entry = await findEntry(file, entryName);
    return entry ? await readEntry(file, entry) : undefined;
  } finally {
    await file.close();
  }
}

async function findEntry(file: FileHandle, entryName: string): Promise<CentralEntry | undefined> {
  const { size } = await file.stat();
  if (size < EOCD_MIN_SIZE) {
    throw new ZipFormatError('The file is too small to be an APK.');
  }

  const tailSize = Math.min(size, EOCD_SEARCH_SIZE);
  const tail = await readAt(file, size - tailSize, tailSize);
  let eocd = -1;
  for (let offset = tail.length - EOCD_MIN_SIZE; offset >= 0; offset--) {
    if (tail.readUInt32LE(offset) === EOCD_SIGNATURE) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) {
    throw new ZipFormatError('The file is not a ZIP archive, so it is not a valid APK.');
  }

  const entryCount = tail.readUInt16LE(eocd + 10);
  const directorySize = tail.readUInt32LE(eocd + 12);
  const directoryOffset = tail.readUInt32LE(eocd + 16);
  if (directoryOffset === 0xffffffff || entryCount === 0xffff) {
    throw new ZipFormatError('ZIP64 archives are not supported.');
  }
  if (directoryOffset + directorySize > size) {
    throw new ZipFormatError('The APK is truncated or damaged.');
  }

  const directory = await readAt(file, directoryOffset, directorySize);
  let offset = 0;
  for (let index = 0; index < entryCount; index++) {
    if (offset + 46 > directory.length || directory.readUInt32LE(offset) !== CENTRAL_SIGNATURE) {
      throw new ZipFormatError('The APK has a damaged file list.');
    }
    const nameLength = directory.readUInt16LE(offset + 28);
    const extraLength = directory.readUInt16LE(offset + 30);
    const commentLength = directory.readUInt16LE(offset + 32);
    const name = directory.toString('utf8', offset + 46, offset + 46 + nameLength);
    if (name === entryName) {
      return {
        method: directory.readUInt16LE(offset + 10),
        compressedSize: directory.readUInt32LE(offset + 20),
        uncompressedSize: directory.readUInt32LE(offset + 24),
        localHeaderOffset: directory.readUInt32LE(offset + 42),
      };
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return undefined;
}

async function readEntry(file: FileHandle, entry: CentralEntry): Promise<Buffer> {
  if (entry.uncompressedSize > MAX_ENTRY_SIZE || entry.compressedSize > MAX_ENTRY_SIZE) {
    throw new ZipFormatError('The entry is too large.');
  }
  const header = await readAt(file, entry.localHeaderOffset, 30);
  if (header.readUInt32LE(0) !== LOCAL_SIGNATURE) {
    throw new ZipFormatError('The APK has a damaged entry header.');
  }
  // The local header's name and extra fields can differ in length from the central
  // directory's copy, so the data offset must come from the local header.
  const dataOffset = entry.localHeaderOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
  const data = await readAt(file, dataOffset, entry.compressedSize);

  switch (entry.method) {
    case METHOD_STORED:
      return data;
    case METHOD_DEFLATED:
      return inflateRawSync(data, { maxOutputLength: MAX_ENTRY_SIZE });
    default:
      throw new ZipFormatError(`Unsupported compression method ${entry.method}.`);
  }
}

async function readAt(file: FileHandle, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await file.read(buffer, 0, length, position);
  if (bytesRead !== length) {
    throw new ZipFormatError('Unexpected end of file.');
  }
  return buffer;
}
