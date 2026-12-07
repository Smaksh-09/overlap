import type { ReactNode } from "react";
import "./globals.css";
import { WorkspaceLayout } from "./workspace";
export const metadata = {
  title: "Overlap",
  description: "Startup outreach workspace",
};
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body><WorkspaceLayout>{children}</WorkspaceLayout></body>
    </html>
  );
}
