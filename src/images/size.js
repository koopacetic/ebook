// Read pixel dimensions from PNG / JPEG / GIF headers without decoding.
export function imageSize(b) {
  if (b[0] === 0x89 && b[1] === 0x50) return { w: be32(b, 16), h: be32(b, 20), type: 'png' };
  if (b[0] === 0x47 && b[1] === 0x49) return { w: b[6] | b[7] << 8, h: b[8] | b[9] << 8, type: 'gif' };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: be16(b, i + 5), w: be16(b, i + 7), type: 'jpeg' };
      i += 2 + be16(b, i + 2);
    }
  }
  return null;
}
const be16 = (b, i) => b[i] << 8 | b[i + 1];
const be32 = (b, i) => (b[i] << 24 | b[i + 1] << 16 | b[i + 2] << 8 | b[i + 3]) >>> 0;
