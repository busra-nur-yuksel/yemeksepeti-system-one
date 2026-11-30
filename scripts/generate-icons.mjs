import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const SIZES = [16, 32, 48, 128];
const OUTPUT_DIR = path.resolve('extension/icons');

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc ^= buffer[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const radius = size * 0.46;
  const cornerRadius = size * 0.24;

  const setPixel = (x, y, r, g, b, a) => {
    const idx = (y * size + x) * 4;
    const srcA = a / 255;
    const dstA = buf[idx + 3] / 255;
    const outA = srcA + dstA * (1 - srcA);
    if (outA <= 0) return;
    buf[idx] = Math.round((r * srcA + buf[idx] * dstA * (1 - srcA)) / outA);
    buf[idx + 1] = Math.round((g * srcA + buf[idx + 1] * dstA * (1 - srcA)) / outA);
    buf[idx + 2] = Math.round((b * srcA + buf[idx + 2] * dstA * (1 - srcA)) / outA);
    buf[idx + 3] = Math.round(outA * 255);
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Rounded square background (#FA0050 -> #D90045 gradient)
      const qx = Math.abs(x - cx) - (size / 2 - cornerRadius - 0.5);
      const qy = Math.abs(y - cy) - (size / 2 - cornerRadius - 0.5);
      const dist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - cornerRadius;
      const bgAlpha = Math.max(0, Math.min(1, 0.5 - dist));
      if (bgAlpha > 0) {
        const t = y / size;
        const r = Math.round(250 - t * 28);
        const g = Math.round(0 + t * 8);
        const b = Math.round(80 - t * 14);
        setPixel(x, y, r, g, b, Math.round(bgAlpha * 255));
      }

      // Plate outer circle (white)
      const dPlate = Math.hypot(x - cx, y - cy);
      const outerR = radius * 0.72;
      const innerR = radius * 0.52;
      const plateAlpha = Math.max(0, Math.min(1, outerR - dPlate + 0.6));
      if (plateAlpha > 0) {
        setPixel(x, y, 255, 255, 255, Math.round(plateAlpha * 255));
      }

      // Plate inner subtle ring (#FFE3EC)
      const ringDist = Math.abs(dPlate - innerR);
      const ringThickness = Math.max(0.7, size * 0.032);
      const ringAlpha = Math.max(0, Math.min(1, ringThickness - ringDist + 0.4));
      if (ringAlpha > 0 && dPlate < outerR) {
        setPixel(x, y, 250, 0, 80, Math.round(ringAlpha * 110));
      }

      // Center 4-point sparkle/star (representing "Şanslı" single-choice decision)
      const nx = (x - cx) / (radius * 0.36);
      const ny = (y - cy) / (radius * 0.36);
      const starDist = Math.pow(Math.abs(nx), 0.65) + Math.pow(Math.abs(ny), 0.65);
      const starAlpha = Math.max(0, Math.min(1, (1.0 - starDist) * (size / 14)));
      if (starAlpha > 0) {
        setPixel(x, y, 250, 0, 80, Math.round(starAlpha * 255));
      }
    }
  }

  return encodePng(size, size, buf);
}

fs.mkdirSync(OUTPUT_DIR, { recursive: true });
for (const size of SIZES) {
  const png = renderIcon(size);
  const outPath = path.join(OUTPUT_DIR, `icon${size}.png`);
  fs.writeFileSync(outPath, png);
  console.log(`Generated ${outPath} (${png.length} bytes)`);
}
