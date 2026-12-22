"use server";

import { NextResponse } from "next/server";
import { exec } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import path from "path";
import os from "os";

const execAsync = promisify(exec);

const getDataDir = () => path.join(os.homedir(), ".local", "share", "kilo");
const getAuthPath = () => path.join(getDataDir(), "auth.json");
// Kilo membangun daftar provider dari kilo.jsonc (bukan auth.json) — pola
// sama dengan opencode-settings lokal: provider["9router"] @ai-sdk/openai-compatible.
const getConfigDir = () => path.join(os.homedir(), ".config", "kilo");
const getConfigPath = () => path.join(getConfigDir(), "kilo.jsonc");
const PROVIDER_ID = "9router";
const getVscodeSettingsPath = () => path.join(os.homedir(), ".config", "Code", "User", "settings.json");

const checkInstalled = async () => {
  try {
    const isWindows = os.platform() === "win32";
    const command = isWindows ? "where kilo" : "which kilo";
    const env = isWindows
      ? { ...process.env, PATH: `${process.env.APPDATA}\\npm;${process.env.PATH}` }
      : process.env;
    await execAsync(command, { windowsHide: true, env });
    return true;
  } catch {
    try {
      await fs.access(getAuthPath());
      return true;
    } catch {
      return false;
    }
  }
};

const readJson = async (filePath) => {
  try {
    const content = await fs.readFile(filePath, "utf-8");
    // Tolerate JSONC (trailing commas) and treat unparseable files as "no config"
    // rather than throwing a 500 that the UI misreads as "tool not installed".
    const stripped = content.replace(/,(\s*[}\]])/g, "$1");
    return JSON.parse(stripped);
  } catch (error) {
    return null;
  }
};

const has9RouterConfig = (config) => {
  const baseURL = config?.provider?.[PROVIDER_ID]?.options?.baseURL;
  return typeof baseURL === "string" && baseURL.length > 0;
};

// Baca kilo.jsonc yang sudah ada. File ada tapi tidak ter-parse (komentar
// JSONC dsb.) -> { unparsable: true } agar POST menolak 409 dan tidak
// menimpa konfigurasi user; file belum ada -> { config: {} }.
const readKiloConfig = async () => {
  let content;
  try {
    content = await fs.readFile(getConfigPath(), "utf-8");
  } catch {
    return { config: {} };
  }
  const stripped = content.replace(/,(\s*[}\]])/g, "$1");
  try {
    const parsed = JSON.parse(stripped);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { unparsable: true };
    if (parsed.provider !== undefined && (typeof parsed.provider !== "object" || Array.isArray(parsed.provider))) {
      return { unparsable: true };
    }
    return { config: parsed };
  } catch {
    return { unparsable: true };
  }
};

export async function GET() {
  try {
    const installed = await checkInstalled();
    if (!installed) {
      return NextResponse.json({ installed: false, settings: null, message: "Kilo Code CLI is not installed" });
    }
    const auth = await readJson(getAuthPath());
    const { config } = await readKiloConfig();
    return NextResponse.json({
      installed: true,
      settings: { auth: auth ? Object.keys(auth) : [] },
      has9Router: has9RouterConfig(config),
      authPath: getAuthPath(),
      configPath: getConfigPath(),
    });
  } catch (error) {
    console.log("Error checking kilo settings:", error);
    return NextResponse.json({ error: "Failed to check kilo settings" }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const { baseUrl, apiKey, model } = await request.json();
    if (!baseUrl || !apiKey || !model) {
      return NextResponse.json({ error: "baseUrl, apiKey and model are required" }, { status: 400 });
    }

    const normalizedBaseUrl = baseUrl.endsWith("/v1") ? baseUrl : `${baseUrl}/v1`;

    // Provider ditulis ke kilo.jsonc; file tak ter-parse ditolak sebelum
    // apa pun ditulis agar konfigurasi user tidak tertimpa.
    const { config, unparsable } = await readKiloConfig();
    if (unparsable) {
      return NextResponse.json(
        { error: "kilo.jsonc exists but could not be parsed; refusing to overwrite it" },
        { status: 409 }
      );
    }
    const existingProvider = config.provider?.[PROVIDER_ID] || {};
    config.provider = {
      ...(config.provider || {}),
      [PROVIDER_ID]: {
        ...existingProvider,
        npm: "@ai-sdk/openai-compatible",
        name: "9Router",
        options: { ...(existingProvider.options || {}), baseURL: normalizedBaseUrl },
        models: {
          ...(existingProvider.models || {}),
          [model]: existingProvider.models?.[model] || { name: model },
        },
      },
    };
    await fs.mkdir(getConfigDir(), { recursive: true });
    await fs.writeFile(getConfigPath(), JSON.stringify(config, null, 2));

    // Kredensial: entri type "api" yang dibaca Kilo, terikat provider id.
    // Entri lama type "api-key" tidak di-decode Kilo — diganti.
    await fs.mkdir(getDataDir(), { recursive: true });
    const auth = (await readJson(getAuthPath())) || {};
    if (auth["openai-compatible"]?.type === "api-key") delete auth["openai-compatible"];
    auth[PROVIDER_ID] = { type: "api", key: apiKey };
    await fs.writeFile(getAuthPath(), JSON.stringify(auth, null, 2));

    // Best-effort: update VS Code extension settings
    try {
      const vscode = (await readJson(getVscodeSettingsPath())) || {};
      vscode["kilocode.customProvider"] = { name: "9Router", baseURL: normalizedBaseUrl, apiKey };
      vscode["kilocode.defaultModel"] = model;
      await fs.writeFile(getVscodeSettingsPath(), JSON.stringify(vscode, null, 2));
    } catch { /* VS Code settings not writable */ }

    return NextResponse.json({ success: true, message: "Kilo Code settings applied successfully!", authPath: getAuthPath(), configPath: getConfigPath() });
  } catch (error) {
    console.log("Error updating kilo settings:", error);
    return NextResponse.json({ error: "Failed to update kilo settings" }, { status: 500 });
  }
}

export async function DELETE() {
  try {
    // Cabut provider dari kilo.jsonc (file tak ter-parse dibiarkan apa adanya).
    const { config, unparsable } = await readKiloConfig();
    if (!unparsable && config.provider?.[PROVIDER_ID]) {
      delete config.provider[PROVIDER_ID];
      await fs.writeFile(getConfigPath(), JSON.stringify(config, null, 2));
    }

    const auth = await readJson(getAuthPath());
    if (!auth) {
      return NextResponse.json({ success: true, message: "No settings file to reset" });
    }
    delete auth["openai-compatible"];
    delete auth["9router"];
    await fs.writeFile(getAuthPath(), JSON.stringify(auth, null, 2));

    try {
      const vscode = await readJson(getVscodeSettingsPath());
      if (vscode) {
        delete vscode["kilocode.customProvider"];
        delete vscode["kilocode.defaultModel"];
        await fs.writeFile(getVscodeSettingsPath(), JSON.stringify(vscode, null, 2));
      }
    } catch { /* ignore */ }

    return NextResponse.json({ success: true, message: "9Router settings removed from Kilo Code" });
  } catch (error) {
    console.log("Error resetting kilo settings:", error);
    return NextResponse.json({ error: "Failed to reset kilo settings" }, { status: 500 });
  }
}
