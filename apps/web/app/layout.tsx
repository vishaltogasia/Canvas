import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Canvas | Localized image editing",
  description: "A focused workspace for iterative, localized image editing.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}