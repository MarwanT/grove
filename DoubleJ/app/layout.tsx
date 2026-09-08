import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import "./globals.css";
import RegisterSW from "@/components/RegisterSW";
import OutboxProvider from "@/components/OutboxProvider";
import TabSyncProvider from "@/components/TabSyncProvider";
import SyncBanners from "@/components/SyncBanners";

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
        <RegisterSW />
        <OutboxProvider>
          <TabSyncProvider>
            {children}
            {/* ONE stacking shell for every fixed bottom sync notice — inside both
                providers so it can read both contexts. */}
            <SyncBanners />
          </TabSyncProvider>
        </OutboxProvider>
      </body>
    </html>
  );
}
