import { NextResponse } from "next/server";
import { getSettings, updateSettings } from "@/lib/localDb";
import { invalidateModelsCache } from "@/lib/modelsCache";
import { applyOutboundProxyEnv } from "@/lib/network/outboundProxy";
import { resetComboRotation } from "open-sse/services/combo.js";
import { normalizeProviderOverridesMap } from "@/lib/providerOverrides";
import bcrypt from "bcryptjs";
import { redactProxyUrlCredentials, restoreProxyUrlCredentials } from "./proxyUrlRedact.js";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const SETTINGS_RESPONSE_HEADERS = {
  "Cache-Control": "no-store"
};

// Secrets must never be mass-assigned from request body (CWE-915)
const PROTECTED_SETTING_KEYS = ["password", "mitmSudoEncrypted"];

export async function GET() {
  try {
    const settings = await getSettings();
    // mitmSudoEncrypted ikut disaring: sudo password terenkripsi reversibel,
    // dan tidak ada komponen dashboard yang membacanya dari respons ini.
    const { password, oidcClientSecret, mitmSudoEncrypted, ...safeSettings } = settings;
    safeSettings.outboundProxyUrl = redactProxyUrlCredentials(safeSettings.outboundProxyUrl);
    safeSettings.oidcConfigured = !!(safeSettings.oidcIssuerUrl && safeSettings.oidcClientId && oidcClientSecret);
    
    const enableRequestLogs = process.env.ENABLE_REQUEST_LOGS === "true";
    const enableTranslator = process.env.ENABLE_TRANSLATOR === "true";
    
    return NextResponse.json({ 
      ...safeSettings, 
      enableRequestLogs,
      enableTranslator,
      hasPassword: !!password
    }, { headers: SETTINGS_RESPONSE_HEADERS });
  } catch (error) {
    console.log("Error getting settings:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PATCH(request) {
  try {
    const body = await request.json();

    // Strip protected secrets before any internal handling sets them
    for (const key of PROTECTED_SETTING_KEYS) delete body[key];

    // providerOverrides memakai aturan validasi yang sama dengan
    // PUT /api/providers/[id]/overrides (blocked list dsb.) — jangan sampai
    // bisa di-bypass lewat PATCH ini.
    if (Object.prototype.hasOwnProperty.call(body, "providerOverrides")) {
      const { overrides, error } = normalizeProviderOverridesMap(body.providerOverrides);
      if (error) {
        return NextResponse.json({ error }, { status: 400 });
      }
      body.providerOverrides = overrides;
    }

    // If updating password, hash it
    if (body.newPassword) {
      const settings = await getSettings();
      const currentHash = settings.password;

      // Verify current password if it exists
      if (currentHash) {
        if (!body.currentPassword) {
          return NextResponse.json({ error: "Current password required" }, { status: 400 });
        }
        const isValid = await bcrypt.compare(body.currentPassword, currentHash);
        if (!isValid) {
          return NextResponse.json({ error: "Invalid current password" }, { status: 401 });
        }
      } else {
        // First time setting password, no current password needed
        // Allow empty currentPassword or default "123456"
        if (body.currentPassword && body.currentPassword !== "123456") {
           return NextResponse.json({ error: "Invalid current password" }, { status: 401 });
        }
      }

      const salt = await bcrypt.genSalt(10);
      body.password = await bcrypt.hash(body.newPassword, salt);
      delete body.newPassword;
      delete body.currentPassword;
    }

    if (Object.prototype.hasOwnProperty.call(body, "oidcClientSecret")) {
      if (!body.oidcClientSecret || !String(body.oidcClientSecret).trim()) {
        delete body.oidcClientSecret;
      }
    }

    // Form dashboard menampilkan outboundProxyUrl ter-redaksi ("***"); kiriman
    // balik placeholder itu berarti pertahankan kredensial tersimpan.
    if (typeof body.outboundProxyUrl === "string" && body.outboundProxyUrl.includes("***")) {
      const current = await getSettings();
      body.outboundProxyUrl = restoreProxyUrlCredentials(body.outboundProxyUrl, current.outboundProxyUrl);
    }

    const settings = await updateSettings(body);

    // Apply outbound proxy settings immediately (no restart required)
    if (
      Object.prototype.hasOwnProperty.call(body, "outboundProxyEnabled") ||
      Object.prototype.hasOwnProperty.call(body, "outboundProxyUrl") ||
      Object.prototype.hasOwnProperty.call(body, "outboundNoProxy")
    ) {
      applyOutboundProxyEnv(settings);
    }

    // Invalidate combo rotation state when strategy settings change
    if (
      Object.prototype.hasOwnProperty.call(body, "comboStrategy") ||
      Object.prototype.hasOwnProperty.call(body, "comboStickyRoundRobinLimit") ||
      Object.prototype.hasOwnProperty.call(body, "comboStrategies")
    ) {
      resetComboRotation();
    }

    // Daftar model yang diiklankan /v1/models ikut berubah -> kosongkan cache.
    if (
      Object.prototype.hasOwnProperty.call(body, "modelVisibilityAllowlist") ||
      Object.prototype.hasOwnProperty.call(body, "modelVisibilityDenylist")
    ) {
      invalidateModelsCache();
    }

    if (
      Object.prototype.hasOwnProperty.call(body, "claudeAutoPing") ||
      Object.prototype.hasOwnProperty.call(body, "codexAutoPing")
    ) {
      // Keep the scheduler absent when no account opted in; load its provider graph only on demand.
      import("@/shared/services/quotaAutoPing")
        .then(({ configureQuotaAutoPing }) => {
          configureQuotaAutoPing(settings);
        })
        .catch((error) => console.warn("[AutoPing] settings update failed:", error.message));
    }

    // Ide #2: toggle warmup ON berlaku langsung tanpa restart.
    if (body.fillFirstWarmupEnabled === true) {
      import("@/lib/fillFirstWarmup")
        .then(({ triggerFillFirstWarmup }) => {
          triggerFillFirstWarmup();
        })
        .catch((error) => console.warn("[FillFirstWarmup] trigger gagal:", error.message));
    }

    const { password, oidcClientSecret, mitmSudoEncrypted, ...safeSettings } = settings;
    safeSettings.outboundProxyUrl = redactProxyUrlCredentials(safeSettings.outboundProxyUrl);
    safeSettings.oidcConfigured = !!(safeSettings.oidcIssuerUrl && safeSettings.oidcClientId && oidcClientSecret);
    return NextResponse.json(safeSettings, { headers: SETTINGS_RESPONSE_HEADERS });
  } catch (error) {
    console.log("Error updating settings:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
