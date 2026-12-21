// A ZIP archive produced as it is read: nothing is kept in memory or on disk.
// Sizes and CRC follow each body (data descriptors). No ZIP64: the caller stays
// under ZIP_MAX_BYTES and ZIP_MAX_FILES.
import zlib from 'zlib';
import { pipeline, Readable } from 'stream';

export const ZIP_MAX_BYTES = 0xe0000000; // room for headers and incompressible data under 4 GB
export const ZIP_MAX_FILES = 65_000;

export interface ZipEntry { name: string; size: number; body: () => AsyncIterable<Buffer> }

export async function* zipArchive(entries: ZipEntry[], when = new Date()): AsyncGenerator<Buffer, void, unknown> {
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const date = (Math.max(0, when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const central: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    // Fields common to both headers: version, flags (descriptor + UTF-8 names), deflate, date.
    const common = Buffer.alloc(10);
    common.writeUInt16LE(20, 0); common.writeUInt16LE(0x0808, 2); common.writeUInt16LE(8, 4);
    common.writeUInt16LE(time, 6); common.writeUInt16LE(date, 8);
    const start = offset;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); common.copy(local, 4); local.writeUInt16LE(name.length, 26);
    yield local; yield name;
    offset += local.length + name.length;

    let crc = 0, size = 0, packed = 0;
    const source = Readable.from((async function* () {
      for await (const chunk of entry.body()) { crc = zlib.crc32(chunk, crc); size += chunk.length; yield chunk; }
      if (size !== entry.size) throw new Error(`${entry.name} is incomplete in the store`);
    })());
    const deflate = zlib.createDeflateRaw();
    pipeline(source, deflate, () => { /* an error also destroys `deflate`, which the loop below reports */ });
    for await (const chunk of deflate) { packed += chunk.length; yield chunk; }

    const sizes = Buffer.alloc(12);
    sizes.writeUInt32LE(crc, 0); sizes.writeUInt32LE(packed, 4); sizes.writeUInt32LE(size, 8);
    yield Buffer.from([0x50, 0x4b, 0x07, 0x08]); yield sizes;
    offset += packed + 16;

    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0); header.writeUInt16LE(20, 4); common.copy(header, 6); sizes.copy(header, 16);
    header.writeUInt16LE(name.length, 28); header.writeUInt32LE(start, 42);
    central.push(header, name);
  }

  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  yield directory; yield end;
}
