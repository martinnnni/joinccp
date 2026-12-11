export const maxFileBytes = 10 * 1024 * 1024;
export const maxBatchBytes = 30 * 1024 * 1024;

const types = {
  doc: ["application/msword", /^d0cf11e0a1b11ae1/],
  docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", /^504b0304/],
  xls: ["application/vnd.ms-excel", /^d0cf11e0a1b11ae1/],
  xlsx: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", /^504b0304/],
  pdf: ["application/pdf", /^255044462d/],
  jpg: ["image/jpeg", /^ffd8ff/],
  png: ["image/png", /^89504e470d0a1a0a/],
  webp: ["image/webp", /^52494646.{8}57454250/],
  gif: ["image/gif", /^474946383[79]61/],
  heic: ["image/heic", /^.{8}66747970(?:68656963|68656978|68657663|68657678|6d696631|6d736631)/],
  heif: ["image/heif", /^.{8}66747970(?:68656963|68656978|68657663|68657678|6d696631|6d736631)/]
};
const imageExtensions = ["jpg", "jpeg", "png", "webp", "gif", "heic", "heif"];
const materialExtensions = ["doc", "docx", "pdf", ...imageExtensions];
const formExtensions = [...materialExtensions, "xls", "xlsx"];

export function fileExtension(name) {
  return /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() || "";
}

export function uploadType(name, forms = false) {
  const ext = fileExtension(name);
  if (!(forms ? formExtensions : materialExtensions).includes(ext)) return null;
  const [mime, signature] = types[ext === "jpeg" ? "jpg" : ext];
  return { ext, mime, signature };
}

export function attachmentName(file, forms = false) {
  const original = file.name.trim() || "附件";
  if (uploadType(original, forms) || (forms && /\.(csv|txt)$/i.test(original))) {
    const suffix = "." + fileExtension(original);
    return original.length <= 150 ? original : original.slice(0, 150 - suffix.length) + suffix;
  }
  const ext = Object.keys(types).find(ext => types[ext][0] === file.type);
  const name = ext ? original.slice(0, 149 - ext.length) + "." + ext : original;
  return uploadType(name, forms) ? name : original;
}

export function normalizedAttachment(file, forms = false) {
  const name = attachmentName(file, forms);
  return name === file.name ? file : new File([file], name, { type: file.type, lastModified: file.lastModified });
}

export const materialAccept = [...materialExtensions.map(ext => "." + ext), ...new Set(materialExtensions.map(ext => uploadType("." + ext).mime))].join(",");
export const officeAccept = materialAccept + ",.xls,.xlsx,.csv,.txt,.zip";

const maxZipEntries = 2000;
const maxZipUncompressedBytes = 64 * 1024 * 1024;
const forbiddenOfficeEntry = /(?:^|\/)(?:vbaproject\.bin|vbadata\.xml|activex\/|macrosheets\/)/i;

// 解析 ZIP 中央目录以校验 OOXML 文档结构并拒绝含宏/解压炸弹的伪装文件。
function inspectOfficeZip(buffer, ext) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const minEocd = 22;
  if (bytes.length < minEocd) return false;
  const searchStart = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - minEocd; i >= searchStart; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocdOffset = i; break; }
  }
  if (eocdOffset === -1) return false;
  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (entryCount === 0 || entryCount > maxZipEntries || cdOffset + cdSize > eocdOffset) return false;
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let offset = cdOffset;
  let totalUncompressed = 0;
  let hasContentTypes = false;
  let hasMainDocument = false;
  const mainTarget = ext === "docx" ? "word/document.xml" : "xl/workbook.xml";
  for (let i = 0; i < entryCount; i++) {
    if (offset + 46 > cdOffset + cdSize || view.getUint32(offset, true) !== 0x02014b50) return false;
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    if (offset + 46 + nameLen + extraLen + commentLen > cdOffset + cdSize) return false;
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxZipUncompressedBytes) return false;
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen)).replaceAll("\\", "/");
    if (forbiddenOfficeEntry.test(name)) return false;
    const lower = name.toLowerCase();
    if (lower === "[content_types].xml") hasContentTypes = true;
    if (lower === mainTarget) hasMainDocument = true;
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return hasContentTypes && hasMainDocument;
}

export async function matchesUploadType(file, type) {
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const header = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  if (!type.signature.test(header)) return false;
  if (type.ext === "docx" || type.ext === "xlsx") {
    return inspectOfficeZip(await file.arrayBuffer(), type.ext);
  }
  return true;
}
