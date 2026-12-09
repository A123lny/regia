import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export default function DraftNotFound() {
  return (
    <div className="space-y-4">
      <Link
        href="/contenuti"
        className="inline-flex items-center gap-1 text-sm text-text-muted hover:text-primary"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> Contenuti
      </Link>
      <div className="rounded-lg border border-border bg-surface p-8 text-center">
        <h1 className="font-serif text-2xl font-semibold text-text">Contenuto non trovato</h1>
        <p className="mt-2 text-sm text-text-muted">
          La bozza che cerchi non esiste, è stata eliminata o appartiene a un altro marchio.
        </p>
      </div>
    </div>
  );
}
