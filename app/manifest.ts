import type { MetadataRoute } from "next";

/**
 * Makes the CRM installable on a phone ("Add to Home Screen"): its own icon, opens full screen without
 * browser bars. There is deliberately no offline copy: nothing from the CRM is stored on the phone.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "ESS CRM",
    short_name: "ESS CRM",
    description: "Environmental Safeguard Solutions — jobs, properties, and compliance work",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f4f7f4",
    theme_color: "#146432",
    icons: [
      { src: "/app-icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/app-icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/app-icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Long-press the icon on the home screen for these.
    shortcuts: [
      { name: "New job", url: "/jobs/new" },
      { name: "Messages", url: "/inbox" },
      { name: "Calendar", url: "/schedule?view=day" },
    ],
  };
}
