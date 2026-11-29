import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AuthProvider } from "@/lib/auth-context";
import { ThemeProvider } from "@/lib/theme-context";
import { AiSupportWidget } from "@/components/support/AiSupportWidget";
import { LuxuryCursor } from "@/components/ui/LuxuryCursor";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export const metadata: Metadata = {
  title: "USMAN AI GTM — Find. Engage. Convert. Grow.",
  description: "Enterprise AI-powered B2B sales intelligence, prospecting, research, omnichannel outreach, CRM, and revenue automation.",
  keywords: ["B2B prospecting", "lead intelligence", "AI outreach", "CRM", "revenue operations", "WhatsApp Business", "Cold email"],
  authors: [{ name: "USMAN AI GTM" }],
  icons: {
    icon: "/favicon.ico",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#07090e] text-slate-100 antialiased selection:bg-blue-600 selection:text-white">
        <ThemeProvider>
          <AuthProvider>
            <LuxuryCursor />
            {children}
            <AiSupportWidget />
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
