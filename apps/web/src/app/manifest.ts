import type { MetadataRoute } from "next";

// F-14 (OQ-28): lets a patient add the portal to their home screen. iPhone and iPad deliver web push only
// to a portal opened from the home screen.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "DentaQueue — Dental Clinic UM",
    short_name: "DentaQueue",
    description: "Appointments and live queue updates for the General Dental Clinic, Universiti Malaya.",
    start_url: "/patient/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#f7f8f6",
    theme_color: "#087b78",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
