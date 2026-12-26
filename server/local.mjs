// What belongs to this computer and not to the project: the conversation log and which CLI conversation each
// agent is on. It lives in <dir>/.maestro/local, a folder that tells git to ignore it.
import fs from 'node:fs';
import path from 'node:path';

export function localDir(dataDir) {
  const dir = path.join(dataDir, 'local');
  const ignore = path.join(dir, '.gitignore');
  if (!fs.existsSync(ignore)) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(ignore, '*\n');
  }
  return dir;
}

// Bytes [from, to) of a file.
function readRange(file, from, to) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(Math.max(0, to - from));
    let got = 0;
    while (got < buf.length) {
      const n = fs.readSync(fd, buf, got, buf.length - got, from + got);
      if (!n) break;
      got += n;
    }
    return buf.subarray(0, got);
  } finally {
    fs.closeSync(fd);
  }
}

// The last lines of a file, reading at most `bytes` of it. The logs of long conversations reach 100 MB, and
// what matters is at the end.
export function tailLines(file, bytes) {
  let size;
  try {
    size = fs.statSync(file).size;
  } catch {
    return [];
  }
  const from = Math.max(0, size - bytes);
  const lines = readRange(file, from, size).toString('utf8').split('\n');
  if (from > 0) lines.shift(); // the first one was cut in half
  return lines.filter(Boolean);
}

export function headLines(file, bytes) {
  try {
    const size = fs.statSync(file).size;
    const lines = readRange(file, 0, Math.min(size, bytes)).toString('utf8').split('\n');
    if (size > bytes) lines.pop();
    return lines.filter(Boolean);
  } catch {
    return [];
  }
}

// A half-written line (the process died, the disk filled up) is skipped, not fatal.
export function parseLine(line) {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

export function sizeOf(file) {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

// Follows a file that only grows (and may not exist yet): each call returns the complete lines added since
// the last one. `offset` is where to begin, so reading can go on from where another run stopped.
export class Follower {
  constructor(file, offset = 0) {
    this.file = file;
    this.offset = offset;
  }

  read(max = 4 * 1024 * 1024) {
    let size;
    try {
      size = fs.statSync(this.file).size;
    } catch {
      return [];
    }
    if (size < this.offset) this.offset = size; // replaced by a shorter file
    if (size === this.offset) return [];
    const from = Math.max(this.offset, size - max);
    const buf = readRange(this.file, from, size);
    const end = buf.lastIndexOf(10); // the last line may still be being written
    if (end < 0) return [];
    const lines = buf.toString('utf8', 0, end).split('\n');
    if (from > this.offset) lines.shift(); // skipped ahead into the middle of a line
    this.offset = from + end + 1;
    return lines.filter(Boolean);
  }
}
