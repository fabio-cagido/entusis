import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Ayolia",
    short_name: "Ayolia",
    description:
      "Ayolia — Páginas, mapas mentais, quadros Kanban e agenda em uma única base unificada.",
    start_url: "/today",
    display: "standalone",
    background_color: "#090d16",
    theme_color: "#6366f1",
    orientation: "portrait-primary",
    icons: [
      {
        src: "/logo.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/logo.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
