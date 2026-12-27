import { afterEach, describe, expect, it, vi } from "vitest";
import {
  extractBase64FromDataUrl,
  isAllowedReceiptFile,
  isPdfReceiptFile,
  normalizeImageReceiptDataUrl,
  normalizeMimeType,
  readPdfReceiptAsDataUrl,
} from "../lib/receiptFile";

function mockFileReaderResult(result: string | ArrayBuffer | null) {
  const OriginalFileReader = globalThis.FileReader;
  class StubFileReader {
    result: string | ArrayBuffer | null = null;
    onload: ((ev: ProgressEvent<FileReader>) => unknown) | null = null;
    onerror: ((ev: ProgressEvent<FileReader>) => unknown) | null = null;
    readAsDataURL() {
      queueMicrotask(() => {
        this.result = result;
        this.onload?.({} as ProgressEvent<FileReader>);
      });
    }
  }
  vi.stubGlobal("FileReader", StubFileReader);
  return () => vi.stubGlobal("FileReader", OriginalFileReader);
}

describe("receiptFile helpers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("normalizes MIME types and identifies PDF receipt files", () => {
    expect(normalizeMimeType("Application/PDF; charset=utf-8")).toBe("application/pdf");
    expect(normalizeMimeType("  image/jpeg;charset=binary ")).toBe("image/jpeg");
    expect(normalizeMimeType("")).toBe("");

    const xPdf = new File(["%PDF-1.4"], "invoice", { type: "application/x-pdf" });
    expect(isPdfReceiptFile(xPdf)).toBe(true);
    expect(isAllowedReceiptFile(xPdf)).toBe(true);

    const byExt = new File(["%PDF-1.4"], "Order.PDF", { type: "application/octet-stream" });
    expect(isPdfReceiptFile(byExt)).toBe(true);
    expect(isAllowedReceiptFile(byExt)).toBe(true);

    const imgWithParam = new File(["img"], "photo.jpg", { type: "image/jpeg;charset=binary" });
    expect(isPdfReceiptFile(imgWithParam)).toBe(false);
    expect(isAllowedReceiptFile(imgWithParam)).toBe(true);

    const txt = new File(["hi"], "notes.txt", { type: "text/plain" });
    expect(isAllowedReceiptFile(txt)).toBe(false);
  });

  it("extracts base64 cleanly from valid RFC-2397 data URLs", () => {
    expect(extractBase64FromDataUrl("data:application/pdf;charset=utf-8;base64, JVBERg==\n")).toBe(
      "JVBERg==",
    );
    expect(extractBase64FromDataUrl("data:application/pdf;base64,")).toBeNull();
    expect(extractBase64FromDataUrl("data:")).toBeNull();
    expect(extractBase64FromDataUrl("data:text/plain,hello")).toBeNull();
  });

  it("normalizes PDF data URLs with extra MIME params or non-pdf MIME types", async () => {
    const pdfContent = "%PDF-1.4\n%%EOF\n";
    const expectedB64 = btoa(pdfContent);
    const file = new File([pdfContent], "receipt.pdf", { type: "application/pdf" });

    for (const rawUrl of [
      `data:application/pdf;charset=utf-8;base64,${expectedB64}`,
      `data:application/octet-stream;base64,${expectedB64}`,
      `data:application/x-pdf;base64,${expectedB64}`,
    ]) {
      mockFileReaderResult(rawUrl);
      await expect(readPdfReceiptAsDataUrl(file)).resolves.toBe(
        `data:application/pdf;base64,${expectedB64}`,
      );
    }
  });

  it("falls back to file.arrayBuffer when FileReader returns empty data URLs", async () => {
    const pdfContent = "%PDF-1.4\nhello\n%%EOF\n";
    const expectedB64 = btoa(pdfContent);
    const bytes = new Uint8Array(Array.from(pdfContent, (ch) => ch.charCodeAt(0)));
    const file = new File([bytes], "icloud.pdf", { type: "application/pdf" });
    Object.defineProperty(file, "arrayBuffer", {
      value: vi.fn(async () => bytes.buffer.slice(0)),
    });

    for (const emptyUrl of ["data:", "data:application/pdf;base64,"]) {
      mockFileReaderResult(emptyUrl);
      await expect(readPdfReceiptAsDataUrl(file)).resolves.toBe(
        `data:application/pdf;base64,${expectedB64}`,
      );
    }
  });

  it("rejects 0-byte PDFs with an actionable cloud-storage error message", async () => {
    const emptyFile = new File([], "placeholder.pdf", { type: "application/pdf" });
    await expect(readPdfReceiptAsDataUrl(emptyFile)).rejects.toThrow(
      /empty \(0 bytes\).*iCloud or cloud storage/i,
    );
  });

  it("normalizes image data URLs with extra MIME params and falls back when empty", async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const b64 = btoa(String.fromCharCode(...bytes));
    const file = new File([bytes], "receipt.jpg", { type: "image/jpeg;charset=binary" });
    Object.defineProperty(file, "arrayBuffer", {
      value: vi.fn(async () => bytes.buffer.slice(0)),
    });

    await expect(
      normalizeImageReceiptDataUrl(file, `data:image/jpeg;charset=binary;base64,${b64}`),
    ).resolves.toBe(`data:image/jpeg;base64,${b64}`);

    const untypedFile = new File([bytes], "receipt.jpg", { type: "" });
    await expect(
      normalizeImageReceiptDataUrl(untypedFile, `data:image/jpeg;charset=binary;base64,${b64}`),
    ).resolves.toBe(`data:image/jpeg;base64,${b64}`);

    await expect(normalizeImageReceiptDataUrl(file, "data:")).resolves.toBe(
      `data:image/jpeg;base64,${b64}`,
    );

    const emptyImg = new File([], "empty.jpg", { type: "image/jpeg" });
    await expect(normalizeImageReceiptDataUrl(emptyImg, "data:")).rejects.toThrow(
      /empty \(0 bytes\).*iCloud or cloud storage/i,
    );
  });
});
