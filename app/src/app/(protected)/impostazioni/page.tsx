import type { Metadata } from "next";
import Link from "next/link";
import { LogOut, Share2 } from "lucide-react";
import { getSessionOrRedirect } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Impostazioni" };
import { getAdminClient } from "@/lib/db/admin";
import { ROLE_LABELS, hasCapability, type Role } from "@/lib/auth/permissions";
import {
  listBrands,
  listBrandSocialAccounts,
  SOCIAL_PLATFORMS,
  type BrandSocialAccount,
} from "@/modules/m02-brand/public";
import {
  getAiSafetyStatus,
  getSpendSummaries,
  getPlatformBranding,
} from "@/modules/m11-admin/public";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { logout } from "@/app/(protected)/logout-action";
import { SocialConfigClient } from "./social-config-client";
import { ProfileNameClient } from "./profile-name-client";
import { AiKillSwitchCard } from "@/components/admin/ai-kill-switch-card";
import { AiBudgetsCard } from "@/components/admin/ai-budgets-card";
import { ConnectionsHealthCard } from "@/components/admin/connections-health-card";
import { PlatformBrandingCard } from "@/components/admin/platform-branding-card";
import { HelpButton } from "@/components/help/help-button";
import { ChannelCredentialsCard } from "@/components/admin/channel-credentials-card";
import { listChannelsAction } from "@/modules/m05-publishing";

const ROLE_VARIANTS: Record<Role, "default" | "secondary" | "outline"> = {
  owner: "default",
  editor: "secondary",
  delegate: "outline",
  agent: "outline",
};

// Whitelist dei codici errore OAuth Meta → messaggi fissi server-side.
// Niente testo arbitrario propagato dalla query string: reflected injection
// / phishing via link con ?meta_desc=testo_cattivo.
const META_ERROR_MESSAGES: Record<string, string> = {
  app_not_configured:
    "L'app Meta non è configurata sul server: le variabili META_APP_ID e META_APP_SECRET non sono presenti in produzione. L'Owner deve impostarle in Vercel → Settings → Environment Variables (ambiente Production) e redeployare.",
  state_invalid_or_expired:
    "La richiesta di collegamento Meta è scaduta o manomessa. Riprova a cliccare 'Collega con Meta'.",
  state_mismatch:
    "La sessione OAuth non corrisponde al tuo utente. Riprova a cliccare 'Collega con Meta'.",
  exchange_failed:
    "Meta ha rifiutato lo scambio del codice OAuth. Verifica che l'URI di reindirizzamento in Meta → Facebook Login sia esattamente quello di Regìa.",
  list_pages_failed:
    "Collegamento Meta fatto, ma la lettura delle Pagine Facebook è fallita. Riprova; se persiste, controlla i permessi in Meta.",
  missing_params: "La callback Meta è arrivata senza i parametri attesi.",
  missing_brand: "brandId mancante nella callback.",
  session_expired:
    "La sessione OAuth intermedia è scaduta (10 minuti). Riprova il collegamento.",
  session_mismatch:
    "La sessione OAuth intermedia appartiene a un altro utente / org.",
  brand_mismatch:
    "Il marchio della sessione OAuth non corrisponde al brand selezionato.",
  brand_not_found: "Marchio non trovato.",
  access_denied: "Hai negato l'autorizzazione su Facebook.",
};

function metaErrorMessage(code: string): string {
  const safe = META_ERROR_MESSAGES[code];
  if (safe) return safe;
  // Codice sconosciuto: niente eco del codice (potrebbe essere HTML
  // malevolo). Messaggio generico.
  return "Collegamento Meta non riuscito. Riprova; se persiste, verifica la configurazione Meta.";
}

function maskUrl(url: string): string {
  // Maschera gli ultimi N caratteri prima del path
  try {
    const u = new URL(url);
    const host = u.hostname;
    if (host.length <= 4) return url;
    const masked = host.slice(0, host.length - 4) + "****";
    u.hostname = masked;
    return u.origin;
  } catch {
    return url.slice(0, url.length - 4) + "****";
  }
}

function maskApiKey(raw: string | undefined): { present: boolean; masked: string } {
  const key = (raw ?? "").trim();
  if (!key) return { present: false, masked: "" };
  // Non mostrare byte finali della key (fingerprint). Prefix (max 8 char) + lunghezza.
  const prefix = key.slice(0, Math.min(8, key.length));
  return { present: true, masked: `${prefix}… (${key.length} char)` };
}

export default async function ImpostazioniPage({
  searchParams,
}: {
  searchParams?: Promise<{ meta_err?: string }>;
}) {
  const sp = (await searchParams) ?? {};
  const session = await getSessionOrRedirect();
  const admin = getAdminClient();

  const { data: userRow } = await admin.auth.admin.getUserById(session.userId);
  const email = userRow.user?.email ?? "—";
  const userMeta = (userRow.user?.user_metadata ?? {}) as Record<string, unknown>;
  const currentDisplayName =
    (typeof userMeta["full_name"] === "string" && userMeta["full_name"]) ||
    (typeof userMeta["name"] === "string" && userMeta["name"]) ||
    "";

  // AI kill switch + budget: solo Owner (team.manage)
  const canManageAiSafety = hasCapability(session.role, "team.manage");
  const aiSafetyStatus = canManageAiSafety ? await getAiSafetyStatus(session.organizationId) : null;
  const aiSpendSummaries = canManageAiSafety
    ? await getSpendSummaries(session.organizationId)
    : null;
  const platformBranding = canManageAiSafety
    ? await getPlatformBranding(session.organizationId)
    : null;

  // Social accounts config: solo Owner (credentials sono dati sensibili)
  const canConfigureSocial = hasCapability(session.role, "brand.crud");
  const brands = canConfigureSocial ? await listBrands(session.organizationId, "active") : [];
  const socialAccounts: BrandSocialAccount[] = [];
  if (canConfigureSocial) {
    for (const b of brands) {
      const accs = await listBrandSocialAccounts(session.organizationId, b.id);
      socialAccounts.push(...accs);
    }
  }

  // Canali di invio: solo Owner (publishing.credentials.manage)
  const canManageChannels = hasCapability(session.role, "publishing.credentials.manage");
  const channels = canManageChannels ? await listChannelsAction() : [];
  const emailCred = channels.find((c) => c.channel === "email");
  const waCred = channels.find((c) => c.channel === "whatsapp");

  const supabaseUrl = process.env["NEXT_PUBLIC_SUPABASE_URL"] ?? "";
  const appVersion = process.env["npm_package_version"] ?? "0.1.0";
  // AS fix typo: Vercel espone VERCEL_GIT_COMMIT_SHA automaticamente in build.
  // GIT_SHA era una variabile mai popolata → stampava "n/d" nonostante il
  // footer avesse il commit corretto.
  const gitSha =
    (process.env["VERCEL_GIT_COMMIT_SHA"] ?? process.env["GIT_SHA"] ?? "").slice(0, 7) ||
    "dev";

  const anthropic = maskApiKey(process.env["ANTHROPIC_API_KEY"]);
  const voyage = maskApiKey(process.env["VOYAGE_API_KEY"]);
  const gemini = maskApiKey(process.env["GEMINI_API_KEY"]);
  const falKey = maskApiKey(process.env["FAL_KEY"]);
  const creatomateKey = maskApiKey(process.env["CREATOMATE_API_KEY"]);

  // Commit sha (Vercel ne espone la versione completa; la tagliamo a 7 char).
  const commitSha = (process.env["VERCEL_GIT_COMMIT_SHA"] ?? "").slice(0, 7) || "dev";

  return (
    <div className="space-y-8">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-text-muted">
          Profilo, chiavi API, interruttore di arresto AI, tetti di spesa e integrazioni.
        </p>
        <HelpButton pageKey="impostazioni" />
      </div>

      {sp.meta_err && (
        <div className="rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          <div className="font-medium">Collegamento Meta non riuscito</div>
          {/* Codice errore mappato server-side a messaggio noto. Niente testo
              arbitrario dalla query string: evita reflected injection /
              phishing via link tipo ?meta_err=...&meta_desc=testo_cattivo. */}
          <p className="mt-1 text-xs text-danger/90">{metaErrorMessage(sp.meta_err)}</p>
        </div>
      )}

      {/* Sezione profilo */}
      <Card className="border-border bg-surface">
        <CardHeader>
          <CardTitle className="font-serif text-xl">Il tuo profilo</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <ProfileNameClient initialName={currentDisplayName} />

          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium uppercase tracking-wide text-text-muted">
              Email
            </span>
            <span className="text-sm text-text">{email}</span>
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium uppercase tracking-wide text-text-muted">
              Ruolo
            </span>
            <div>
              <Badge variant={ROLE_VARIANTS[session.role] ?? "outline"}>
                {ROLE_LABELS[session.role] ?? session.role}
              </Badge>
            </div>
          </div>

          {/* Blocco AU: Organization ID spostato in "Avanzate (tecnico)" a fondo pagina. */}

          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium uppercase tracking-wide text-text-muted">MFA</span>
            <span className="text-sm text-text-muted">
              Non richiesto adesso.{" "}
              <span className="text-xs text-text-muted/70">
                (Attivazione pianificata in fase successiva.)
              </span>
            </span>
          </div>
        </CardContent>
      </Card>

      {/* AI kill switch — solo Owner */}
      {canManageAiSafety && aiSafetyStatus && <AiKillSwitchCard initialStatus={aiSafetyStatus} />}

      {/* Tetti spesa AI — solo Owner */}
      {canManageAiSafety && aiSpendSummaries && <AiBudgetsCard summaries={aiSpendSummaries} />}

      {/* Salute connessioni social — solo Owner */}
      {canConfigureSocial && (
        <ConnectionsHealthCard
          brands={brands}
          accounts={socialAccounts}
          metaConfigured={Boolean(process.env["META_APP_ID"] && process.env["META_APP_SECRET"])}
        />
      )}

      {/* White label piattaforma — solo Owner */}
      {canManageAiSafety && platformBranding && <PlatformBrandingCard initial={platformBranding} />}

      {/* Sezione Account social (per-brand, per-platform) — solo Owner */}
      {canConfigureSocial && (
        <Card className="border-border bg-surface">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 font-serif text-xl">
              <Share2 className="h-5 w-5" /> Account social
            </CardTitle>
            <CardDescription>
              Credenziali di pubblicazione per ogni marchio e piattaforma. Le credenziali sono al
              sicuro nel database e mai mostrate in chiaro dopo il primo salvataggio.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SocialConfigClient
              brands={brands}
              accounts={socialAccounts}
              schemas={SOCIAL_PLATFORMS}
            />
          </CardContent>
        </Card>
      )}

      {/* Canali di invio (email/WhatsApp) — solo Owner */}
      {canManageChannels && (
        <section className="space-y-4">
          <h2 className="text-xl font-bold">Canali di invio</h2>
          <p className="text-sm text-gray-600">
            Configura le API key dei provider (Resend per email, Twilio per WhatsApp). Le chiavi
            sono cifrate in Supabase Vault, mai visibili in chiaro dopo il salvataggio.
          </p>
          <ChannelCredentialsCard
            channel="email"
            provider="resend"
            configured={!!emailCred}
            enabled={emailCred?.enabled ?? false}
            verifiedAt={emailCred?.verifiedAt ?? null}
            lastTestError={emailCred?.lastTestError ?? null}
          />
          <ChannelCredentialsCard
            channel="whatsapp"
            provider="twilio"
            configured={!!waCred}
            enabled={waCred?.enabled ?? false}
            verifiedAt={waCred?.verifiedAt ?? null}
            lastTestError={waCred?.lastTestError ?? null}
          />
        </section>
      )}

      {/* Link a sotto-pagine di config avanzata */}
      <Card className="border-border bg-surface">
        <CardHeader>
          <CardTitle className="font-serif text-xl">Configurazioni avanzate</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <Link
            href="/impostazioni/ricorrenze"
            className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-2 hover:border-primary/40"
          >
            <span className="text-text">Ricorrenze annuali</span>
            <span className="text-xs text-text-muted">Natale, gomme, ferie...</span>
          </Link>
          {session.role === "owner" && (
            <>
              <Link
                href="/impostazioni/memoria-agente"
                className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-2 hover:border-primary/40"
              >
                <span className="text-text">Memoria agente</span>
                <span className="text-xs text-text-muted">
                  Cosa l&apos;AI ha imparato dall&apos;uso
                </span>
              </Link>
              <Link
                href="/impostazioni/provider-media"
                className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-2 hover:border-primary/40"
              >
                <span className="text-text">Provider media</span>
                <span className="text-xs text-text-muted">
                  ToS/diritti fornitori AI immagini/video
                </span>
              </Link>
              <Link
                href="/impostazioni/meta-ads"
                className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-2 hover:border-primary/40"
              >
                <span className="text-text">Meta Ads &middot; Sponsorizzazioni</span>
                <span className="text-xs text-text-muted">
                  Tetto singola campagna, durata max, STOP globale
                </span>
              </Link>
              <Link
                href="/impostazioni/pubblicazione-automatica"
                className="flex items-center justify-between rounded-md border border-border bg-surface px-3 py-2 hover:border-primary/40"
              >
                <span className="text-text">Pubblicazione automatica</span>
                <span className="text-xs text-text-muted">
                  Interruttore cron per marchio + In uscita + Scaduti
                </span>
              </Link>
            </>
          )}
        </CardContent>
      </Card>

      {/* Blocco AU: sezione "Avanzate (tecnico)" collassata di default.
          Raccoglie Organization ID + Ambiente + (sotto, Owner-only) Chiavi AI. */}
      <details className="rounded-xl border border-border bg-surface open:bg-surface">
        <summary className="cursor-pointer px-6 py-4 font-serif text-xl text-text">
          Avanzate (tecnico)
        </summary>
        <div className="space-y-4 px-6 pb-6 pt-2">
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium uppercase tracking-wide text-text-muted">
              Organization ID
            </span>
            <code className="rounded bg-surface-muted px-2 py-1 text-xs text-text">
              {session.organizationId}
            </code>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium uppercase tracking-wide text-text-muted">
              URL Supabase
            </span>
            <code className="rounded bg-surface-muted px-2 py-1 text-xs text-text">
              {supabaseUrl ? maskUrl(supabaseUrl) : "—"}
            </code>
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium uppercase tracking-wide text-text-muted">
              Versione app
            </span>
            <code className="rounded bg-surface-muted px-2 py-1 text-xs text-text">
              {appVersion}
            </code>
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium uppercase tracking-wide text-text-muted">
              Commit
            </span>
            <code className="rounded bg-surface-muted px-2 py-1 text-xs text-text">{gitSha}</code>
          </div>
        </div>
      </details>

      {/* Sezione chiavi AI (read-only, RNF-1) — solo Owner */}
      {/* Blocco AU: wrappata in details "Chiavi AI" collassata di default */}
      {session.role === "owner" && (
        <details className="rounded-xl border border-border bg-surface">
          <summary className="cursor-pointer px-6 py-4 font-serif text-xl text-text">
            Chiavi AI (tecnico)
          </summary>
          <div className="space-y-4 px-6 pb-6 pt-2">
            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium uppercase tracking-wide text-text-muted">
                Google Gemini (generazione testi, robottino)
              </span>
              {gemini.present ? (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-success">chiave presente</span>
                  <code className="rounded bg-surface-muted px-2 py-1 text-xs text-text">
                    {gemini.masked}
                  </code>
                </div>
              ) : (
                <span className="text-sm text-danger">chiave non impostata</span>
              )}
              <span className="text-[11px] text-text-muted/80">
                &quot;Chiave presente&quot; non significa &quot;chiamata riuscita&quot;: una chiave
                scaduta o senza budget pu&ograve; comunque fallire a runtime.
              </span>
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium uppercase tracking-wide text-text-muted">
                Anthropic API (Claude, generazione testi)
              </span>
              {anthropic.present ? (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-success">chiave presente</span>
                  <code className="rounded bg-surface-muted px-2 py-1 text-xs text-text">
                    {anthropic.masked}
                  </code>
                </div>
              ) : (
                <span className="text-sm text-danger">chiave non impostata</span>
              )}
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium uppercase tracking-wide text-text-muted">
                Voyage AI (confronto semantico post, usato per anti-ripetizioni)
              </span>
              {voyage.present ? (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-success">chiave presente</span>
                  <code className="rounded bg-surface-muted px-2 py-1 text-xs text-text">
                    {voyage.masked}
                  </code>
                </div>
              ) : (
                <span className="text-sm text-danger">non configurata (opzionale)</span>
              )}
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium uppercase tracking-wide text-text-muted">
                fal.ai (generazione immagini)
              </span>
              {falKey.present ? (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-success">chiave presente</span>
                  <code className="rounded bg-surface-muted px-2 py-1 text-xs text-text">
                    {falKey.masked}
                  </code>
                </div>
              ) : (
                <span className="text-sm text-danger">chiave non impostata</span>
              )}
              <span className="text-[11px] text-text-muted/80">
                Oltre alla chiave serve un provider attivo con slug <code>fal-ai</code> in{" "}
                <Link href="/impostazioni/provider-media" className="underline hover:no-underline">
                  Provider media
                </Link>
                .
              </span>
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium uppercase tracking-wide text-text-muted">
                Creatomate (video e immagini da template)
              </span>
              {creatomateKey.present ? (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-success">chiave presente</span>
                  <code className="rounded bg-surface-muted px-2 py-1 text-xs text-text">
                    {creatomateKey.masked}
                  </code>
                </div>
              ) : (
                <span className="text-sm text-danger">chiave non impostata</span>
              )}
              <span className="text-[11px] text-text-muted/80">
                Oltre alla chiave serve un provider attivo con slug <code>creatomate</code> in{" "}
                <Link href="/impostazioni/provider-media" className="underline hover:no-underline">
                  Provider media
                </Link>
                . I template specifici per marchio si registrano in Marchio → sezione Creatomate.
              </span>
            </div>

            <p className="border-t border-border pt-3 text-xs text-text-muted">
              Le chiavi sono configurate come variabili d&apos;ambiente del deploy.
            </p>
          </div>
        </details>
      )}

      {/* Link diagnostica — visibile solo all'Owner */}
      {session.role === "owner" && (
        <div className="rounded-md border border-border bg-surface p-3 text-xs">
          <Link
            href="/impostazioni/diagnostica"
            className="font-medium text-primary hover:underline"
          >
            → Diagnostica integrazioni
          </Link>
          <span className="ml-2 text-text-muted">
            Testa con un click Gemini, fal.ai, Creatomate, Storage, rendering template.
          </span>
        </div>
      )}

      {/* Versione/commit in produzione — utile per capire se un fix è attivo */}
      <div className="border-t border-border pt-4 text-xs text-text-muted">
        Versione:{" "}
        <code className="rounded bg-surface-muted px-1.5 py-0.5 text-[11px]">{commitSha}</code>
      </div>

      {/* Logout */}
      <div className="pt-2">
        <form action={logout}>
          <Button
            type="submit"
            variant="outline"
            className="flex items-center gap-2 border-danger/40 text-danger hover:bg-danger/10"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Esci dalla piattaforma
          </Button>
        </form>
      </div>
    </div>
  );
}
