export const ALLOWED_RECEIPT_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

const EMPTY_FILE_MSG =
  "file is empty (0 bytes). If it is stored in iCloud or cloud storage, download it locally first and retry.";
const UNREADABLE_FILE_MSG =
  "file is empty or could not be read. If it is stored in iCloud or cloud storage, download it locally first and retry.";

export function normalizeMimeType(type: string | null | undefined): string {
  return (type || "").split(";")[0].trim().toLowerCase();
}

export function isPdfReceiptFile(file: File): boolean {
  const mime = normalizeMimeType(file.type);
  return (
    mime === "application/pdf" ||
    mime === "application/x-pdf" ||
    (file.name || "").trim().toLowerCase().endsWith(".pdf")
  );
}

export function isAllowedReceiptFile(file: File): boolean {
  return ALLOWED_RECEIPT_IMAGE_TYPES.has(normalizeMimeType(file.type)) || isPdfReceiptFile(file);
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Could not read receipt file"));
      }
    };
    reader.onerror = () => reject(new Error("Could not read receipt file"));
    reader.readAsDataURL(file);
  });
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return "";
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function extractBase64FromDataUrl(dataUrl: string): string | null {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(0, commaIdx).trim();
  if (!/^data:[^,]*;\s*base64$/i.test(header)) return null;
  const b64 = dataUrl.slice(commaIdx + 1).replace(/\s+/g, "");
  return b64 || null;
}

export async function readPdfReceiptAsDataUrl(file: File): Promise<string> {
  if (file.size === 0) {
    throw new Error(EMPTY_FILE_MSG);
  }
  const rawUrl = await readFileAsDataUrl(file);
  let b64 = extractBase64FromDataUrl(rawUrl);
  if (!b64 && typeof file.arrayBuffer === "function") {
    const buf = await file.arrayBuffer();
    b64 = bytesToBase64(new Uint8Array(buf)) || null;
  }
  if (!b64) {
    throw new Error(UNREADABLE_FILE_MSG);
  }
  return `data:application/pdf;base64,${b64}`;
}

export async function normalizeImageReceiptDataUrl(file: File, rawUrl: string): Promise<string> {
  let b64 = extractBase64FromDataUrl(rawUrl);
  if (!b64 && file.size > 0 && typeof file.arrayBuffer === "function") {
    const buf = await file.arrayBuffer();
    b64 = bytesToBase64(new Uint8Array(buf)) || null;
  }
  if (!b64) {
    throw new Error(file.size === 0 ? EMPTY_FILE_MSG : UNREADABLE_FILE_MSG);
  }
  let mime = normalizeMimeType(file.type);
  if (!mime) {
    const match = /^data:([^;,]+)/i.exec(rawUrl.trim());
    mime = normalizeMimeType(match?.[1]);
  }
  if (!mime) {
    mime = "image/jpeg";
  }
  return `data:${mime};base64,${b64}`;
}
