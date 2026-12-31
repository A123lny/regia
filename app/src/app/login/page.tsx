import { redirect } from "next/navigation";
import { login } from "./actions";
import { getServerClient } from "@/lib/db/server";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordField } from "./password-field";
import { LoginAnimated } from "./login-animated";

function safeDecodeError(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  // Se già autenticato → dashboard.
  const supabase = await getServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect("/dashboard");

  const params = await searchParams;
  const hasError = Boolean(params.error);

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#FAF7F2] px-4 py-12">
      {/* Blocco AW: pagina crema, tutto centrato. Il componente client
          LoginAnimated incapsula l'animazione del ciak + sessionStorage
          (si vede solo alla prima apertura in questa sessione browser).
          Se c'e' un errore di login nei searchParams, saltiamo l'animazione
          (apre gia' ferma). */}
      <LoginAnimated hasError={hasError}>
        {params.error && (
          <p className="mb-4 w-full max-w-sm rounded-md border border-danger/30 bg-danger/10 p-3 text-sm text-danger">
            {safeDecodeError(params.error)}
          </p>
        )}
        <form
          action={login}
          className="rg-form flex w-full max-w-sm flex-col gap-4 rounded-2xl border border-[#E4DBCE] bg-white p-8 shadow-lg"
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="email">Email</Label>
            <Input id="email" name="email" type="email" required autoComplete="email" autoFocus />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="password">Password</Label>
            <PasswordField />
          </div>
          <Button
            type="submit"
            className="mt-2 h-11 bg-[#A84A2D] text-white hover:bg-[#7F3720]"
          >
            Accedi
          </Button>
        </form>
      </LoginAnimated>
    </main>
  );
}
