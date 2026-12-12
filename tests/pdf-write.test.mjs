import test from "node:test";
import assert from "node:assert/strict";
import { jpegDimensions, jpegToPdf } from "../frontend/pdf-write.js";

// 构造一个结构合法的最小 JPEG：SOI + SOF0（含宽高）+ EOI。
// 不用于实际解码，仅验证尺寸解析与 PDF 字节结构。
const syntheticJpeg = (width, height) => {
  const b = new Uint8Array(17);
  b[0] = 0xff; b[1] = 0xd8;          // SOI
  b[2] = 0xff; b[3] = 0xc0;          // SOF0
  b[4] = 0x00; b[5] = 17;            // 段长（含长度字段本身）
  b[6] = 0x08;                       // 精度
  b[7] = (height >> 8) & 0xff; b[8] = height & 0xff;
  b[9] = (width >> 8) & 0xff; b[10] = width & 0xff;
  b[11] = 0x03;                      // 分量数
  b[12] = 0x01; b[13] = 0x11; b[14] = 0x00; // 分量 1
  b[15] = 0xff; b[16] = 0xd9;        // EOI
  return b;
};

test("jpegDimensions 从 SOF 段读取宽高", () => {
  assert.deepEqual(jpegDimensions(syntheticJpeg(200, 300)), { width: 200, height: 300 });
  assert.deepEqual(jpegDimensions(syntheticJpeg(1280, 720)), { width: 1280, height: 720 });
});

test("jpegDimensions 拒绝非 JPEG 字节", () => {
  assert.throws(() => jpegDimensions(new Uint8Array([0x50, 0x4b, 0x03, 0x04])), /JPEG/);
});

test("jpegToPdf 生成结构正确的单页 PDF 并嵌入原图字节", () => {
  const jpeg = syntheticJpeg(200, 300);
  const pdf = jpegToPdf(jpeg);
  const text = new TextDecoder("latin1").decode(pdf);

  // 头尾与关键对象
  assert.ok(pdf[0] === 0x25 && pdf[1] === 0x50 && pdf[2] === 0x44 && pdf[3] === 0x46, "应以 %PDF 开头");
  assert.ok(text.endsWith("%%EOF"), "应以 %%EOF 结尾");
  assert.ok(text.includes("/Subtype /Image"), "应包含图像 XObject");
  assert.ok(text.includes("/Filter /DCTDecode"), "JPEG 应直接以 DCTDecode 嵌入");
  assert.ok(text.includes("/Width 200") && text.includes("/Height 300"), "应写有正确的像素宽高");
  assert.ok(text.includes("/MediaBox [0 0 595.28 841.89]"), "纵向图应使用 A4 纵向页面");

  // 原图字节应完整出现在图像流中
  const needle = String.fromCharCode(...jpeg);
  assert.ok(text.includes(needle), "PDF 中应包含原始 JPEG 字节流");

  // xref 各偏移应精确指向 "N 0 obj"
  const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(text)[1]);
  const xrefText = text.slice(startxref);
  const entries = [...xrefText.matchAll(/^(\d{10}) 00000 n /gm)].map(m => Number(m[1]));
  assert.equal(entries.length, 5, "应有 5 个对象");
  entries.forEach((offset, i) => {
    const head = text.slice(offset, offset + (String(i + 1) + " 0 obj").length);
    assert.equal(head, (i + 1) + " 0 obj", "对象 " + (i + 1) + " 的偏移应指向其头部");
  });
});

test("jpegToPdf 横向图使用 A4 横向页面", () => {
  const pdf = jpegToPdf(syntheticJpeg(1280, 720));
  const text = new TextDecoder("latin1").decode(pdf);
  assert.ok(text.includes("/MediaBox [0 0 841.89 595.28]"), "横向图应使用 A4 横向页面");
});
