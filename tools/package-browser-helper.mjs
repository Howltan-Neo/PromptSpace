import { readFile } from 'node:fs/promises';
import { crc32, deflateRawSync } from 'node:zlib';

export async function makeClientZip(files) {
  const entries = [];
  const directory = [];
  let offset = 0;
  for (const [file,source] of files) {
    const name = Buffer.from(file);
    const data = await readFile(source);
    const compressed = deflateRawSync(data);
    const checksum = crc32(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50,0);
    header.writeUInt16LE(20,4);
    header.writeUInt16LE(0x0800,6);
    header.writeUInt16LE(8,8);
    header.writeUInt16LE(33,12);
    header.writeUInt32LE(checksum,14);
    header.writeUInt32LE(compressed.length,18);
    header.writeUInt32LE(data.length,22);
    header.writeUInt16LE(name.length,26);
    entries.push(header,name,compressed);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50,0);
    record.writeUInt16LE(20,4);
    record.writeUInt16LE(20,6);
    record.writeUInt16LE(0x0800,8);
    record.writeUInt16LE(8,10);
    record.writeUInt16LE(33,14);
    record.writeUInt32LE(checksum,16);
    record.writeUInt32LE(compressed.length,20);
    record.writeUInt32LE(data.length,24);
    record.writeUInt16LE(name.length,28);
    record.writeUInt32LE(offset,42);
    directory.push(record,name);
    offset += header.length+name.length+compressed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0);
  end.writeUInt16LE(files.length,8);
  end.writeUInt16LE(files.length,10);
  end.writeUInt32LE(directory.reduce((sum,part)=>sum+part.length,0),12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...entries,...directory,end]);
}

export function packageBrowserHelper() {
  return makeClientZip(['manifest.json','background.js','bridge.js','permission.html','permission.js'].map(file=>[file,new URL('../browser-helper/'+file,import.meta.url)]));
}
