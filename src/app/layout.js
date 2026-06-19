import "./globals.css";

export const metadata = {
  title: "DocMiracle",
  description: "Ask questions about your documents — and nothing else.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
