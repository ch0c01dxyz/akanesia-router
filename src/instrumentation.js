export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const [{ installProcessExitReporter }, { DATA_DIR }] = await Promise.all([
      import("@/lib/processExitReporter.js"),
      import("@/lib/dataDir.js"),
    ]);
    installProcessExitReporter({ dataDir: DATA_DIR });

    const { initConsoleLogCapture } = await import("@/lib/consoleLogBuffer");
    initConsoleLogCapture();

    // Server-only: lets capabilities.js read the synced catalog without pulling
    // node:fs into the dashboard's browser bundle.
    const { installCatalogSource } = await import("open-sse/providers/catalogOverride.js");
    await installCatalogSource();

    // Server-only: caps yang dideklarasikan user untuk custom model ada di
    // database; diserahkan ke capabilities.js dengan cara yang sama.
    const { installCustomCapsSource } = await import("open-sse/providers/customCapsOverride.js");
    await installCustomCapsSource();

    const { startModelCatalogSync } = await import("@/lib/modelCatalog/sync.js");
    startModelCatalogSync();
  }
}
