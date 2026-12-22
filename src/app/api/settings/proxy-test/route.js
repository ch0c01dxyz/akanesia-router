import { NextResponse } from "next/server";
import { testProxyUrl } from "@/lib/network/proxyTest";
import { getSettings } from "@/lib/localDb";
import { restoreProxyUrlCredentials } from "../proxyUrlRedact.js";

export async function POST(request) {
  try {
    const body = await request.json();
    // Form menampilkan URL ter-redaksi; placeholder "***" diuji dengan
    // kredensial tersimpan, bukan literal "***".
    let proxyUrl = body?.proxyUrl;
    if (typeof proxyUrl === "string" && proxyUrl.includes("***")) {
      const settings = await getSettings().catch(() => null);
      proxyUrl = restoreProxyUrlCredentials(proxyUrl, settings?.outboundProxyUrl);
    }
    const result = await testProxyUrl({
      proxyUrl,
      testUrl: body?.testUrl,
      timeoutMs: body?.timeoutMs,
    });

    if (result?.ok) {
      return NextResponse.json(result);
    }

    const status = typeof result?.status === "number" ? result.status : 500;
    return NextResponse.json({ ok: false, error: result?.error || "Proxy test failed" }, { status });
  } catch (err) {
    const message = err?.name === "AbortError" ? "Proxy test timed out" : (err?.message || String(err));
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
