// Diagnostica integrazioni: test di connessione reali per ciascun servizio.
// Owner-only. Utile quando qualcosa non funziona ma non è chiaro perché.

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { DiagnosticaClient } from "./diagnostica-client";
import { OrphansPanel } from "./orphans-panel";
import { FalVideoOrphansPanel } from "./fal-video-orphans-panel";

export const metadata: Metadata = { title: "Diagnostica" };

// Diagnostica actions: alcuni test lunghi (Imagen real submit polling
// serverless). Hobby plan Vercel limita a 60s.
export const maxDuration = 60;

export default async function DiagnosticaPage() {
  const session = await getSessionOrRedirect();
  if (session.role !== "owner") notFound();

  return (
    <div className="space-y-6 overflow-x-hidden">
      <header className="space-y-1">
        <h1
          className="text-3xl font-extrabold uppercase tracking-tight text-text"
          style={{ fontFamily: "var(--font-bricolage)" }}
        >
          Diagnostica integrazioni
        </h1>
        <p className="text-sm text-text-muted">
          Chiama ciascun servizio esterno con una richiesta minima reale. Usa questa pagina quando
          qualcosa non funziona ma non è chiaro perché.
        </p>
      </header>
      <DiagnosticaClient />
      <OrphansPanel />
      <FalVideoOrphansPanel />
    </div>
  );
}
