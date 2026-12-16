/**
 * Builds minimal binary-XML manifests and ZIP files for tests, following the same
 * layouts the parsers read. Kept deliberately small: only what the tests need.
 */
import { deflateRawSync } from 'node:zlib';

export interface TestAttribute {
  name: string;
  value: string | number;
  /** Android attribute resource id, to exercise the resource map. */
  resourceId?: number;
}

export interface TestElement {
  name: string;
  attributes?: TestAttribute[];
  children?: TestElement[];
}

export function buildAxml(root: TestElement, options: { utf8?: boolean; stripNames?: boolean } = {}): Buffer {
  // Attribute names with resource ids must come first, matching the resource map.
  const withIds: TestAttribute[] = [];
  const collect = (element: TestElement): void => {
    element.attributes?.forEach((attribute) => {
      if (attribute.resourceId !== undefined && !withIds.some((a) => a.name === attribute.name)) {
        withIds.push(attribute);
      }
    });
    element.children?.forEach(collect);
  };
  collect(root);

  const strings: string[] = withIds.map((attribute) => (options.stripNames ? '' : attribute.name));
  const resourceIds = withIds.map((attribute) => attribute.resourceId ?? 0);
  const intern = (text: string): number => {
    const existing = strings.indexOf(text, withIds.length);
    if (existing >= 0) {
      return existing;
    }
    strings.push(text);
    return strings.length - 1;
  };
  const nameIndex = (attribute: TestAttribute): number => {
    const withId = withIds.findIndex((a) => a.name === attribute.name);
    return withId >= 0 ? withId : intern(attribute.name);
  };

  const elementChunks: Buffer[] = [];
  const emit = (element: TestElement): void => {
    const attributes = element.attributes ?? [];
    const start = Buffer.alloc(16 + 20 + attributes.length * 20);
    start.writeUInt16LE(0x0102, 0);
    start.writeUInt16LE(16, 2);
    start.writeUInt32LE(start.length, 4);
    start.writeUInt32LE(0xffffffff, 12);
    start.writeUInt32LE(0xffffffff, 16);
    start.writeUInt32LE(intern(element.name), 20);
    start.writeUInt16LE(20, 24);
    start.writeUInt16LE(20, 26);
    start.writeUInt16LE(attributes.length, 28);
    attributes.forEach((attribute, index) => {
      const at = 36 + index * 20;
      start.writeUInt32LE(0xffffffff, at);
      start.writeUInt32LE(nameIndex(attribute), at + 4);
      start.writeUInt16LE(8, at + 12);
      if (typeof attribute.value === 'string') {
        const valueIndex = intern(attribute.value);
        start.writeUInt32LE(valueIndex, at + 8);
        start.writeUInt8(0x03, at + 15);
        start.writeUInt32LE(valueIndex, at + 16);
      } else {
        start.writeUInt32LE(0xffffffff, at + 8);
        start.writeUInt8(0x10, at + 15);
        start.writeUInt32LE(attribute.value, at + 16);
      }
    });
    elementChunks.push(start);
    element.children?.forEach(emit);
    const end = Buffer.alloc(24);
    end.writeUInt16LE(0x0103, 0);
    end.writeUInt16LE(16, 2);
    end.writeUInt32LE(24, 4);
    end.writeUInt32LE(0xffffffff, 16);
    end.writeUInt32LE(intern(element.name), 20);
    elementChunks.push(end);
  };
  emit(root);

  const encoded = strings.map((text) => {
    if (options.utf8) {
      const bytes = Buffer.from(text, 'utf8');
      return Buffer.concat([Buffer.from([text.length, bytes.length]), bytes, Buffer.from([0])]);
    }
    const length = Buffer.alloc(2);
    length.writeUInt16LE(text.length);
    return Buffer.concat([length, Buffer.from(text, 'utf16le'), Buffer.alloc(2)]);
  });
  const offsets = Buffer.alloc(strings.length * 4);
  let cursor = 0;
  encoded.forEach((data, index) => {
    offsets.writeUInt32LE(cursor, index * 4);
    cursor += data.length;
  });
  let stringData = Buffer.concat(encoded);
  stringData = Buffer.concat([stringData, Buffer.alloc((4 - (stringData.length % 4)) % 4)]);
  const poolHeader = Buffer.alloc(28);
  poolHeader.writeUInt16LE(0x0001, 0);
  poolHeader.writeUInt16LE(28, 2);
  poolHeader.writeUInt32LE(28 + offsets.length + stringData.length, 4);
  poolHeader.writeUInt32LE(strings.length, 8);
  poolHeader.writeUInt32LE(options.utf8 ? 0x100 : 0, 16);
  poolHeader.writeUInt32LE(28 + offsets.length, 20);
  const pool = Buffer.concat([poolHeader, offsets, stringData]);

  const resourceMap = Buffer.alloc(8 + resourceIds.length * 4);
  resourceMap.writeUInt16LE(0x0180, 0);
  resourceMap.writeUInt16LE(8, 2);
  resourceMap.writeUInt32LE(resourceMap.length, 4);
  resourceIds.forEach((id, index) => resourceMap.writeUInt32LE(id, 8 + index * 4));

  const body = Buffer.concat([pool, resourceMap, ...elementChunks]);
  const header = Buffer.alloc(8);
  header.writeUInt16LE(0x0003, 0);
  header.writeUInt16LE(8, 2);
  header.writeUInt32LE(8 + body.length, 4);
  return Buffer.concat([header, body]);
}

export function buildZip(entries: { name: string; data: Buffer; deflate?: boolean }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = entry.deflate ? deflateRawSync(entry.data) : entry.data;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(entry.deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(entry.deflate ? 8 : 0, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    centrals.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
