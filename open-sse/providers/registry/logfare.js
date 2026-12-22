export default {
  id: "logfare",
  // Layanan tutup 2026-12-17 (OmniRoute 00da6e211a): disembunyikan dari grid,
  // koneksi tersimpan user tidak dihapus.
  hidden: true,
  priority: 50,
  alias: "logfare",
  display: {
    name: "Logfare",
    icon: "smart_toy",
    color: "#0891B2",
    textIcon: "LO",
    website: "https://logfare.ai",
    notice: {
      text: "Logfare tutup permanen 2026-12-17; provider dinonaktifkan.",
    },
  },
  category: "apikey",
  authType: "apikey",
  transport: {
    baseUrl: "https://logfare.ai/v1/chat/completions",
    validateUrl: "https://logfare.ai/v1/models",
  },
  passthroughModels: true,
  models: [],
};

