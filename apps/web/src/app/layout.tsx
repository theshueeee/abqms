import "./globals.css";
import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: {
    default: "DentaQueue | Dental care, organised",
    template: "%s | DentaQueue",
  },
  description:
    "Appointments and live queue updates for the General Dental Clinic, Universiti Malaya.",
  // F-14: an iPhone opens the portal from the home screen as a web app, which web push needs there.
  appleWebApp: { capable: true, title: "DentaQueue", statusBarStyle: "default" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/icon-180.png" },
};

export const viewport: Viewport = { themeColor: "#087b78" };

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
