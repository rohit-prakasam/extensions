import { defineConfig } from "wxt";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: ({ browser }) => ({
    name: "Aegis Assistant",
    description: "A web assistant that asks before it acts. You choose the AI model and press the final button.",
    action: { default_title: "Open Aegis Assistant" },
    // No debugger, cookies, history or all-sites access. Each site is granted by the user.
    permissions: ["activeTab", "scripting", "storage", ...(browser === "firefox" || browser === "safari" ? [] : ["sidePanel"])],
    optional_host_permissions: ["https://*/*", "http://127.0.0.1/*", "http://localhost/*"],
    content_security_policy: {
      extension_pages: "default-src 'self'; script-src 'self'; object-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https: http://127.0.0.1:* http://localhost:*; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    },
    ...(browser === "firefox"
      ? { browser_specific_settings: { gecko: { id: "aegis-dev@b-agent.invalid", strict_min_version: "140.0", data_collection_permissions: { required: ["websiteContent"] } } } }
      : browser === "safari" ? {} : { minimum_chrome_version: "116" }),
  }),
});
