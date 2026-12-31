"use server";

// Blocco AV: aggiornamento nome profilo salvato in user_metadata.full_name.
// Usato nel saluto di Oggi ("Buongiorno, <nome>"). Tenant-scoped sul
// session.userId: un utente puo' aggiornare solo il proprio nome.

import { revalidatePath } from "next/cache";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { getAdminClient } from "@/lib/db/admin";
import { logAuditEvent } from "@/lib/audit/log";

export async function updateProfileDisplayNameAction(input: {
  displayName: string;
}): Promise<{ ok: boolean; error?: string }> {
  const session = await getSessionOrRedirect();
  const trimmed = input.displayName.trim();
  if (trimmed.length > 60) {
    return { ok: false, error: "Nome troppo lungo (massimo 60 caratteri)." };
  }
  // Pattern permissivo: lettere, spazi, apostrofi, trattini, accenti UTF-8.
  if (trimmed && !/^[\p{L}\p{M}\s'’\-\.]+$/u.test(trimmed)) {
    return { ok: false, error: "Nome contiene caratteri non validi." };
  }
  const admin = getAdminClient();
  const { data: currentUser } = await admin.auth.admin.getUserById(session.userId);
  const currentMeta = (currentUser.user?.user_metadata ?? {}) as Record<string, unknown>;
  const { error } = await admin.auth.admin.updateUserById(session.userId, {
    user_metadata: {
      ...currentMeta,
      full_name: trimmed || null,
    },
  });
  if (error) {
    return { ok: false, error: `Errore salvataggio: ${error.message}` };
  }
  await logAuditEvent({
    organizationId: session.organizationId,
    actorUserId: session.userId,
    actorKind: "user",
    action: "profile.display_name_updated",
    target: `user:${session.userId}`,
    details: { displayName: trimmed || null },
  });
  revalidatePath("/impostazioni");
  revalidatePath("/oggi");
  return { ok: true };
}
