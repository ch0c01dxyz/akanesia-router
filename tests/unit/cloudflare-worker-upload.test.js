import { describe, expect, it } from "vitest";
import { buildCloudflareWorkerUploadRequest } from "../../src/lib/cloudflare-worker-upload.js";

describe("buildCloudflareWorkerUploadRequest (proxy-pools Cloudflare deploy)", () => {
  it("builds a Buffer multipart body with explicit boundary and metadata first", () => {
    const { body, contentType } = buildCloudflareWorkerUploadRequest({
      scriptName: "index.js",
      scriptContent: "export default { fetch() {} };",
      bindings: [],
      metadata: { compatibility_date: "2024-03-20", observability: { enabled: true } },
    });
    expect(Buffer.isBuffer(body)).toBe(true);
    const boundary = contentType.split("boundary=")[1];
    expect(boundary).toBeTruthy();
    const text = body.toString("utf8");
    expect(text).toContain(`--${boundary}\r\nContent-Disposition: form-data; name="metadata"`);
    expect(text).toContain(`"main_module":"index.js"`);
    expect(text).toContain(`"compatibility_date":"2024-03-20"`);
    expect(text).toContain(`Content-Disposition: form-data; name="index.js"; filename="index.js"`);
    expect(text).toContain("export default { fetch() {} };");
    expect(text.endsWith(`--${boundary}--\r\n`)).toBe(true);
  });
});
