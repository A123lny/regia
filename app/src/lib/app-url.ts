// Risoluzione dell'URL base pubblico dell'app, STABILE.
//
// MAI usare process.env.VERCEL_URL direttamente: su ogni deploy Vercel
// genera un URL del singolo deployment (es. regia-cnw5npibt-refi5.vercel.app)
// invece del dominio di produzione (regia-sigma.vercel.app). Di conseguenza
// i redirect_uri OAuth e i webhook finiscono su host che:
//  - non esistono dopo pochi minuti (preview cleanup);
//  - non sono registrati nei provider esterni (Meta, Creatomate, fal);
//  - causano errori "redirect_uri mismatch" al callback.
//
// Priorità:
//  1. APP_BASE_URL      → env dedicata, controllata dall'Owner
//  2. NEXT_PUBLIC_APP_URL → retro-compat con config pre-esistente
//  3. VERCEL_PROJECT_PRODUCTION_URL → Vercel System env, dominio stabile
//     (vale sia in production che in preview, puntando sempre al prod)
//  4. localhost:3000 in dev se niente è impostato
//
// Vedi https://vercel.com/docs/environment-variables/system-environment-variables
export function getAppBaseUrl(): string {
  const explicit = process.env["APP_BASE_URL"]?.trim();
  if (explicit) return explicit.replace(/\/$/, "");

  const legacy = process.env["NEXT_PUBLIC_APP_URL"]?.trim();
  if (legacy) return legacy.replace(/\/$/, "");

  const vercelProd = process.env["VERCEL_PROJECT_PRODUCTION_URL"]?.trim();
  if (vercelProd) return `https://${vercelProd.replace(/\/$/, "")}`;

  if (process.env["NODE_ENV"] !== "production") return "http://localhost:3000";
  return "";
}

/**
 * Lancia se l'URL base non è configurato. Usare nei percorsi critici
 * (OAuth callback, webhook) dove un fallback silente diventa un bug grave.
 */
export function getAppBaseUrlOrThrow(context: string): string {
  const u = getAppBaseUrl();
  if (!u) {
    throw new Error(
      `${context}: URL app non configurato. Imposta APP_BASE_URL su Vercel (es. https://regia-sigma.vercel.app).`,
    );
  }
  return u;
}
