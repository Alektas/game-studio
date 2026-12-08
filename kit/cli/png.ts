import { inflateSync } from 'node:zlib';

/** Доля самого частого цвета и число разных цветов на снимке: так шлюз ловит чёрный и пустой экран. */
export function colorStats(png: Buffer): { distinct: number; dominantShare: number } {
  const { width, height, channels, data } = decode(png);
  const counts = new Map<number, number>();
  const total = width * height;
  for (let i = 0; i < total; i++) {
    const o = i * channels;
    // Огрубление до 4 бит на канал: шум сжатия и сглаживание не считаются разными цветами.
    const key = ((data[o]! >> 4) << 8) | ((data[o + 1]! >> 4) << 4) | (data[o + 2]! >> 4);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let top = 0;
  for (const n of counts.values()) top = Math.max(top, n);
  return { distinct: counts.size, dominantShare: total ? top / total : 1 };
}

function decode(buf: Buffer): { width: number; height: number; channels: number; data: Uint8Array } {
  let pos = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat: Buffer[] = [];
  while (pos < buf.length) {
    const length = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      colorType = body[9]!;
      if (body[8] !== 8 || body[12] !== 0) throw new Error('Снимок в неподдерживаемом формате PNG');
    } else if (type === 'IDAT') {
      idat.push(body);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + length;
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!channels) throw new Error(`Снимок с неподдерживаемым типом цвета PNG: ${colorType}`);

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const data = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? data[dst + x - channels]! : 0;
      const up = y > 0 ? data[dst + x - stride]! : 0;
      const upLeft = y > 0 && x >= channels ? data[dst + x - stride - channels]! : 0;
      let predicted = 0;
      if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        predicted = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      data[dst + x] = (raw[src + x]! + predicted) & 0xff;
    }
  }
  return { width, height, channels, data };
}
