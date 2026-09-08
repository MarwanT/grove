import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import "./globals.css";
import { AcornPosProviders } from "@acorn/pos/react";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist-sans" });

export const metadata: Metadata = {
  title: "Mallool",
  description: "Artisan sourdough order tracker",
  manifest: "/manifest.json",
  appleWebApp: { capable: true, statusBarStyle: "default", title: "Mallool" },
};

export const viewport: Viewport = {
  themeColor: "#78350f",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geist.variable} h-full antialiased`} style={{ colorScheme: "light" }}>
      <body className="h-full bg-stone-50 text-stone-900">
        <AcornPosProviders>{children}</AcornPosProviders>
      </body>
    </html>
  );
}
