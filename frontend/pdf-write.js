// frontend/pdf-write.js — 零依赖：把扫描得到的 JPEG 图封装成单页 PDF（A4）
// 纯函数，可在 Node 中单测；浏览器侧由 app.js 传入扫描件的 JPEG 字节。
// 只做「JPEG 直接嵌入」：DCTDecode 不重编码，PDF 体积与图片几乎一致。

const encoder = new TextEncoder();
const enc = str => encoder.encode(str);
const concat = (...parts) => {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
};
// 避免科学计数法，保留两位小数已足够（PDF 点坐标）
const fmt = n => String(Math.round(n * 100) / 100);

// 从 JPEG 的 SOF 段读取像素尺寸（宽、高）。bytes 可为 Uint8Array / ArrayBuffer / 普通数组。
export function jpegDimensions(bytes) {
  if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error("不是有效的 JPEG 图片，无法生成 PDF。");
  const length = bytes.length;
  let pos = 2;
  while (pos + 4 <= length) {
    if (bytes[pos] !== 0xff) { pos++; continue; }
    const marker = bytes[pos + 1];
    pos += 2;
    // 无长度字段的独立标记：SOI/EOI、RSTn、TEM
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;
    if (pos + 2 > length) break;
    const segLen = (bytes[pos] << 8) | bytes[pos + 1];
    const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
    if (isSof && segLen >= 7 && pos + 7 <= length) {
      const height = (bytes[pos + 3] << 8) | bytes[pos + 4];
      const width = (bytes[pos + 5] << 8) | bytes[pos + 6];
      if (width > 0 && height > 0) return { width, height };
    }
    pos += segLen;
  }
  throw new Error("无法读取 JPEG 尺寸，请重新扫描后再生成 PDF。");
}

// 生成单页 PDF：按图片横竖自动选 A4 纵向/横向，等比缩放居中嵌入。
// 返回 Uint8Array（PDF 字节），可直接 new File([pdf], name, {type:"application/pdf"})。
export function jpegToPdf(jpeg) {
  const bytes = jpeg instanceof Uint8Array ? jpeg : new Uint8Array(jpeg);
  const { width, height } = jpegDimensions(bytes);
  const portrait = height >= width;
  const pageW = portrait ? 595.28 : 841.89; // A4 纵向 / 横向（pt）
  const pageH = portrait ? 841.89 : 595.28;
  const scale = Math.min(pageW / width, pageH / height);
  const w = width * scale, h = height * scale;
  const x = (pageW - w) / 2, y = (pageH - h) / 2;
  const content = enc("q\n" + fmt(w) + " 0 0 " + fmt(h) + " " + fmt(x) + " " + fmt(y) + " cm\n/Im0 Do\nQ");

  const bodies = [
    enc("<< /Type /Catalog /Pages 2 0 R >>"),
    enc("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    enc("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + fmt(pageW) + " " + fmt(pageH) + "] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>"),
    concat(enc("<< /Type /XObject /Subtype /Image /Width " + width + " /Height " + height + " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + bytes.length + " >>\nstream\n"), bytes, enc("\nendstream")),
    concat(enc("<< /Length " + content.length + " >>\nstream\n"), content, enc("\nendstream"))
  ];

  const parts = [concat(enc("%PDF-1.4\n%"), new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3]), enc("\n"))];
  const offsets = new Array(bodies.length);
  for (let i = 0; i < bodies.length; i++) {
    offsets[i] = parts.reduce((sum, part) => sum + part.length, 0);
    parts.push(enc((i + 1) + " 0 obj\n"), bodies[i], enc("\nendobj\n"));
  }
  const xrefPos = parts.reduce((sum, part) => sum + part.length, 0);
  let xref = "xref\n0 " + (bodies.length + 1) + "\n0000000000 65535 f \n";
  for (let i = 0; i < bodies.length; i++) xref += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  parts.push(enc(xref), enc("trailer\n<< /Size " + (bodies.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xrefPos + "\n%%EOF"));
  return concat(...parts);
}
