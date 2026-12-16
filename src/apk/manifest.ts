/**
 * Reads the few facts the extension needs from an APK's compiled AndroidManifest.xml.
 *
 * Inside an APK the manifest is Android's binary XML ("AXML"): a string pool followed
 * by start/end element chunks whose attributes point into that pool. Only the parts
 * needed here are decoded.
 */

const CHUNK_XML = 0x0003;
const CHUNK_STRING_POOL = 0x0001;
const CHUNK_RESOURCE_MAP = 0x0180;
const CHUNK_START_ELEMENT = 0x0102;
const CHUNK_END_ELEMENT = 0x0103;

const UTF8_FLAG = 0x100;
const NO_INDEX = 0xffffffff;

const TYPE_STRING = 0x03;
const TYPE_INT_DEC = 0x10;
const TYPE_INT_HEX = 0x11;

/**
 * Android attribute resource ids. Shrunk apps can strip attribute names from the string
 * pool, but the resource map still identifies them by these ids.
 */
const ATTRIBUTE_IDS: Record<number, string> = {
  0x01010001: 'label',
  0x01010003: 'name',
  0x0101020c: 'minSdkVersion',
  0x0101021b: 'versionCode',
  0x0101021c: 'versionName',
  0x01010270: 'targetSdkVersion',
};

export interface ApkManifest {
  packageName: string;
  versionName?: string;
  versionCode?: number;
  minSdk?: number;
  targetSdk?: number;
  /** Only set when the label is a literal string rather than a resource reference. */
  label?: string;
  /** Fully qualified name of the activity started from the launcher. */
  launchActivity?: string;
}

export class ManifestFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ManifestFormatError';
  }
}

type AttributeValue = string | number;

export function parseManifest(data: Buffer): ApkManifest {
  if (data.length < 8 || data.readUInt16LE(0) !== CHUNK_XML) {
    throw new ManifestFormatError('AndroidManifest.xml is not in binary XML format.');
  }

  let strings: string[] = [];
  let resourceIds: number[] = [];
  const manifest: Partial<ApkManifest> = {};

  // Tracks the element path to find the activity whose intent filter has MAIN + LAUNCHER.
  const stack: string[] = [];
  let currentActivity: string | undefined;
  let filterHasMain = false;
  let filterHasLauncher = false;

  let offset = data.readUInt16LE(2);
  while (offset + 8 <= data.length) {
    const type = data.readUInt16LE(offset);
    const headerSize = data.readUInt16LE(offset + 2);
    const size = data.readUInt32LE(offset + 4);
    if (size < 8 || offset + size > data.length) {
      throw new ManifestFormatError('AndroidManifest.xml is damaged.');
    }

    if (type === CHUNK_STRING_POOL) {
      strings = readStringPool(data, offset);
    } else if (type === CHUNK_RESOURCE_MAP) {
      resourceIds = [];
      for (let position = offset + headerSize; position + 4 <= offset + size; position += 4) {
        resourceIds.push(data.readUInt32LE(position));
      }
    } else if (type === CHUNK_START_ELEMENT) {
      const element = strings[data.readUInt32LE(offset + 20)] ?? '';
      const attributes = readAttributes(data, offset, headerSize, strings, resourceIds);
      stack.push(element);

      switch (element) {
        case 'manifest':
          manifest.packageName = asString(attributes.get('package'));
          manifest.versionName = asString(attributes.get('versionName'));
          manifest.versionCode = asNumber(attributes.get('versionCode'));
          break;
        case 'uses-sdk':
          manifest.minSdk = asNumber(attributes.get('minSdkVersion'));
          manifest.targetSdk = asNumber(attributes.get('targetSdkVersion'));
          break;
        case 'application':
          manifest.label = asString(attributes.get('label'));
          break;
        case 'activity':
        case 'activity-alias':
          currentActivity = asString(attributes.get('name'));
          break;
        case 'intent-filter':
          filterHasMain = false;
          filterHasLauncher = false;
          break;
        case 'action':
          filterHasMain ||= attributes.get('name') === 'android.intent.action.MAIN';
          break;
        case 'category':
          filterHasLauncher ||= attributes.get('name') === 'android.intent.category.LAUNCHER';
          break;
      }
    } else if (type === CHUNK_END_ELEMENT) {
      const element = stack.pop();
      if (element === 'intent-filter' && filterHasMain && filterHasLauncher && currentActivity) {
        manifest.launchActivity ??= currentActivity;
      } else if (element === 'activity' || element === 'activity-alias') {
        currentActivity = undefined;
      }
    }
    offset += size;
  }

  if (!manifest.packageName) {
    throw new ManifestFormatError('AndroidManifest.xml has no package name.');
  }
  if (manifest.launchActivity?.startsWith('.')) {
    manifest.launchActivity = manifest.packageName + manifest.launchActivity;
  }
  return manifest as ApkManifest;
}

function readStringPool(data: Buffer, chunk: number): string[] {
  const count = data.readUInt32LE(chunk + 8);
  const flags = data.readUInt32LE(chunk + 16);
  const stringsStart = chunk + data.readUInt32LE(chunk + 20);
  const utf8 = (flags & UTF8_FLAG) !== 0;
  const strings: string[] = [];
  for (let index = 0; index < count; index++) {
    const position = stringsStart + data.readUInt32LE(chunk + 28 + index * 4);
    strings.push(utf8 ? readUtf8String(data, position) : readUtf16String(data, position));
  }
  return strings;
}

/** UTF-8 strings start with their UTF-16 length and then their byte length. */
function readUtf8String(data: Buffer, position: number): string {
  let cursor = position;
  cursor += (data.readUInt8(cursor) & 0x80) !== 0 ? 2 : 1;
  let byteLength = data.readUInt8(cursor);
  if ((byteLength & 0x80) !== 0) {
    byteLength = ((byteLength & 0x7f) << 8) | data.readUInt8(cursor + 1);
    cursor += 2;
  } else {
    cursor += 1;
  }
  return data.toString('utf8', cursor, cursor + byteLength);
}

/** UTF-16 strings start with their length in code units (two units when very long). */
function readUtf16String(data: Buffer, position: number): string {
  let cursor = position;
  let length = data.readUInt16LE(cursor);
  if ((length & 0x8000) !== 0) {
    length = ((length & 0x7fff) << 16) | data.readUInt16LE(cursor + 2);
    cursor += 4;
  } else {
    cursor += 2;
  }
  return data.toString('utf16le', cursor, cursor + length * 2);
}

function readAttributes(
  data: Buffer,
  chunk: number,
  headerSize: number,
  strings: string[],
  resourceIds: number[],
): Map<string, AttributeValue> {
  // The element extension follows the chunk header: ns, name, then attribute layout.
  const extension = chunk + headerSize;
  const attributeStart = data.readUInt16LE(extension + 8);
  const attributeSize = data.readUInt16LE(extension + 10);
  const attributeCount = data.readUInt16LE(extension + 12);

  const attributes = new Map<string, AttributeValue>();
  for (let index = 0; index < attributeCount; index++) {
    const position = extension + attributeStart + index * attributeSize;
    const nameIndex = data.readUInt32LE(position + 4);
    const name = ATTRIBUTE_IDS[resourceIds[nameIndex] ?? -1] ?? strings[nameIndex] ?? '';
    const rawValue = data.readUInt32LE(position + 8);
    const dataType = data.readUInt8(position + 15);
    const value = data.readUInt32LE(position + 16);

    if (rawValue !== NO_INDEX && strings[rawValue] !== undefined) {
      attributes.set(name, strings[rawValue]);
    } else if (dataType === TYPE_STRING && strings[value] !== undefined) {
      attributes.set(name, strings[value]);
    } else if (dataType === TYPE_INT_DEC || dataType === TYPE_INT_HEX) {
      attributes.set(name, value | 0);
    }
  }
  return attributes;
}

function asString(value: AttributeValue | undefined): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** Numbers may be stored as strings, e.g. versionCode="12" in some build tools. */
function asNumber(value: AttributeValue | undefined): number | undefined {
  if (typeof value === 'number') {
    return value;
  }
  return value !== undefined && /^\d+$/.test(value) ? Number(value) : undefined;
}
