import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import "./globals.css";
import { AcornPosProviders } from "@acorn/pos/react";
import { acornPos } from "@/lib/acorn-pos";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist-sans" });

export const metadata: Metadata = {
  title: "DoubleJ",
  description: "DoubleJ point of sale",
  manifest: "/manifest.json",
  appleWebApp: { capable: true, statusBarStyle: "default", title: "DoubleJ" },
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
        <AcornPosProviders config={acornPos.clientConfig}>{children}</AcornPosProviders>
      </body>
    </html>
  );
}
