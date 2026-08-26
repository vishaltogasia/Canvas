import type { Metadata } from "next";
import "./globals.css";
import Sidebar from "./sidebar";

export const metadata: Metadata = {
  title: "Canvas | Localized image editing",
  description: "A focused workspace for iterative, localized image editing.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body><Sidebar /><div className="page-content">{children}</div></body>
    </html>
  );
}