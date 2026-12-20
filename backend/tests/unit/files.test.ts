import { describe, expect, it } from "vitest";
import { AppError } from "../../src/utils/errors.js";
import { sanitizeOriginalFilename, validateUploadFile } from "../../src/utils/files.js";

async function expectAppError(promise: Promise<unknown>, status: number, code?: string): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.status).toBe(status);
    if (code) expect(appError.code).toBe(code);
    return appError;
  }
  throw new Error("Expected the promise to reject with an AppError");
}

const MAX = 1024 * 1024;
const MINIMAL_PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n", "latin1");
// 1x1 transparent PNG
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

describe("sanitizeOriginalFilename", () => {
  it("strips directories, unsafe characters and control characters", () => {
    expect(sanitizeOriginalFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeOriginalFilename("C:\\Users\\me\\Lecture Notes.pdf")).toBe("Lecture Notes.pdf");
    expect(sanitizeOriginalFilename('a<b>c:d"e|f?g*h\u0000.txt')).toBe("a_b_c_d_e_f_g_h_.txt");
    expect(sanitizeOriginalFilename("   ")).toBe("document");
    expect(sanitizeOriginalFilename("x".repeat(400))).toHaveLength(200);
  });
});

describe("validateUploadFile", () => {
  it("accepts valid UTF-8 text, markdown and HTML files", async () => {
    const md = await validateUploadFile(Buffer.from("# Title\n\nSome **markdown** body."), "Week 3 Notes.md", MAX);
    expect(md).toEqual({ extension: "md", mimeType: "text/markdown", baseName: "Week 3 Notes" });

    const txt = await validateUploadFile(Buffer.from("Plain text with\ttabs and\nnewlines."), "syllabus.TXT", MAX);
    expect(txt).toEqual({ extension: "txt", mimeType: "text/plain", baseName: "syllabus" });

    const html = await validateUploadFile(Buffer.from("<html><body><h1>Hi</h1><p>There</p></body></html>"), "page.html", MAX);
    expect(html.extension).toBe("html");
    expect(html.mimeType).toBe("text/html");

    const htm = await validateUploadFile(Buffer.from("<p>fragment</p>"), "fragment.htm", MAX);
    expect(htm.extension).toBe("htm");
  });

  it("keeps non-ASCII stems and rejects dotfiles that only look like an extension", async () => {
    const result = await validateUploadFile(Buffer.from("hello"), "物理 笔记.txt", MAX);
    expect(result).toEqual({ extension: "txt", mimeType: "text/plain", baseName: "物理 笔记" });
    // ".txt" has no extension according to path.extname, so it is not an accepted upload.
    await expectAppError(validateUploadFile(Buffer.from("hello"), ".txt", MAX), 415, "UNSUPPORTED_MEDIA_TYPE");
  });

  it("accepts files whose binary signature matches PDF", async () => {
    const result = await validateUploadFile(MINIMAL_PDF, "paper.pdf", MAX);
    expect(result).toEqual({ extension: "pdf", mimeType: "application/pdf", baseName: "paper" });
  });

  it("rejects empty files", async () => {
    await expectAppError(validateUploadFile(Buffer.alloc(0), "empty.txt", MAX), 400, "BAD_REQUEST");
    await expectAppError(validateUploadFile(Buffer.from("   \n\n "), "blank.txt", MAX), 400, "BAD_REQUEST");
  });

  it("rejects files above the size limit with 413", async () => {
    const tooBig = Buffer.alloc(MAX + 1, 0x61);
    const error = await expectAppError(validateUploadFile(tooBig, "big.txt", MAX), 413, "PAYLOAD_TOO_LARGE");
    expect(error.message).toContain("1 MB");
  });

  it("rejects unsupported extensions", async () => {
    const error = await expectAppError(validateUploadFile(Buffer.from("MZ"), "tool.exe", MAX), 415, "UNSUPPORTED_MEDIA_TYPE");
    expect(error.message).toContain('".exe"');
    await expectAppError(validateUploadFile(Buffer.from("plain"), "noextension", MAX), 415);
  });

  it("rejects a fake PDF whose bytes do not match the signature", async () => {
    await expectAppError(validateUploadFile(Buffer.from("this is not a pdf"), "fake.pdf", MAX), 415, "UNSUPPORTED_MEDIA_TYPE");
    await expectAppError(validateUploadFile(PNG_BYTES, "image.pdf", MAX), 415);
  });

  it("rejects a fake DOCX", async () => {
    await expectAppError(validateUploadFile(Buffer.from("just some text"), "notes.docx", MAX), 415);
  });

  it("rejects binary or mismatched content disguised with a text extension", async () => {
    await expectAppError(validateUploadFile(PNG_BYTES, "notes.txt", MAX), 415);
    await expectAppError(validateUploadFile(MINIMAL_PDF, "notes.md", MAX), 415);
  });

  it("rejects text files containing NUL bytes, binary control characters or invalid UTF-8", async () => {
    await expectAppError(validateUploadFile(Buffer.from("hello\u0000world"), "a.txt", MAX), 415);
    await expectAppError(validateUploadFile(Buffer.from([0x68, 0x69, 0x01, 0x02, 0x03]), "b.txt", MAX), 415);
    await expectAppError(validateUploadFile(Buffer.from([0x68, 0x69, 0xff, 0xfe, 0xfd]), "c.txt", MAX), 415);
  });

  it("rejects JSON content renamed with a text-like extension because its signature is detected", async () => {
    // file-type does not detect JSON, so verify a detected unrelated format is refused instead.
    await expectAppError(validateUploadFile(Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(32)]), "anim.html", MAX), 415);
  });
});
