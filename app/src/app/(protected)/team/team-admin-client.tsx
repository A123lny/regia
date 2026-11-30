"use client";

// Team admin client: tabella membri + tab attivi/archiviati + menu azioni (owner-only).

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  MoreVertical,
  Pencil,
  Archive,
  ArchiveRestore,
  ShieldCheck,
  User as UserIcon,
  UserPlus,
  Mail as MailIcon,
  X,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { ROLE_LABELS, type Role } from "@/lib/auth/permissions";
import {
  updateMemberRole,
  archiveMember,
  restoreMember,
  inviteTeamMemberAction,
  type TeamMember,
} from "@/modules/m11-admin/public";

const ROLE_VARIANTS: Record<Role, "default" | "secondary" | "outline"> = {
  owner: "default",
  editor: "secondary",
  delegate: "outline",
  agent: "outline",
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("it-IT", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

type Props = {
  members: TeamMember[];
  canManage: boolean;
  showArchived: boolean;
  currentUserId: string;
};

export function TeamAdminClient({ members, canManage, showArchived, currentUserId }: Props) {
  const router = useRouter();
  const [editing, setEditing] = useState<TeamMember | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Role>("editor");
  const [inviteSuccess, setInviteSuccess] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInviteSuccess(null);
    startTransition(async () => {
      const r = await inviteTeamMemberAction({ email: inviteEmail, role: inviteRole });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setInviteSuccess(
        `Invito inviato a ${inviteEmail}. L'utente riceverà un'email con il link per impostare la password.`,
      );
      setInviteEmail("");
      setInviteRole("editor");
      router.refresh();
    });
  }

  function handleArchive(m: TeamMember) {
    setBusyId(m.userId);
    startTransition(async () => {
      try {
        await archiveMember(m.userId);
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Errore archiviazione");
      } finally {
        setBusyId(null);
      }
    });
  }

  function handleRestore(m: TeamMember) {
    setBusyId(m.userId);
    startTransition(async () => {
      try {
        await restoreMember(m.userId);
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Errore ripristino");
      } finally {
        setBusyId(null);
      }
    });
  }

  return (
    <>
      {error && (
        <div className="mb-3 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}{" "}
          <button
            type="button"
            onClick={() => setError(null)}
            className="underline"
            aria-label="Chiudi errore"
          >
            chiudi
          </button>
        </div>
      )}

      {inviteSuccess && (
        <div className="mb-3 rounded-md border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
          {inviteSuccess}
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <Link
            href="/team"
            className={`rounded-md px-2.5 py-1 font-medium ${
              !showArchived
                ? "bg-primary/10 text-primary"
                : "text-text-muted hover:bg-surface-muted"
            }`}
          >
            Attivi
          </Link>
          <Link
            href="/team?showArchived=1"
            className={`rounded-md px-2.5 py-1 font-medium ${
              showArchived ? "bg-primary/10 text-primary" : "text-text-muted hover:bg-surface-muted"
            }`}
          >
            Archiviati
          </Link>
        </div>
        {canManage && !showArchived && (
          <button
            type="button"
            onClick={() => {
              setInviteOpen(true);
              setError(null);
              setInviteSuccess(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-primary-hover"
          >
            <UserPlus className="h-3.5 w-3.5" /> Invita membro
          </button>
        )}
      </div>

      {inviteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setInviteOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full max-w-md rounded-xl border border-border bg-surface p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2
                className="text-xl font-bold text-text"
                style={{ fontFamily: "var(--font-bricolage)" }}
              >
                Invita membro
              </h2>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                className="rounded p-1 text-text-muted hover:bg-surface-muted"
                aria-label="Chiudi"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleInvite} className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-text">Email</label>
                <div className="relative">
                  <MailIcon className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="nome@esempio.it"
                    className="w-full rounded-md border border-border bg-bg px-8 py-1.5 text-sm text-text focus:border-primary focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-text">Ruolo</label>
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as Role)}
                  className="w-full rounded-md border border-border bg-bg px-3 py-1.5 text-sm text-text focus:border-primary focus:outline-none"
                >
                  <option value="editor">
                    {ROLE_LABELS.editor} — genera e programma contenuti
                  </option>
                  <option value="owner">{ROLE_LABELS.owner} — tutti i permessi</option>
                </select>
              </div>
              <p className="text-[11px] text-text-muted">
                L&apos;utente riceverà un&apos;email con un link per impostare la password e
                accedere. Potrà cambiare ruolo o essere archiviato come qualsiasi membro.
              </p>
              <div className="flex justify-end gap-2 border-t border-border pt-3">
                <button
                  type="button"
                  onClick={() => setInviteOpen(false)}
                  className="rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-surface-muted"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-white hover:bg-primary-hover"
                >
                  <UserPlus className="h-3 w-3" /> Invia invito
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <div className="rounded-lg border border-border bg-surface">
        <table className="w-full text-sm">
          <thead className="border-b border-border text-left text-xs uppercase tracking-wider text-text-muted">
            <tr>
              <th className="p-3">Email</th>
              <th className="p-3">Ruolo</th>
              <th className="p-3">MFA</th>
              <th className="p-3">Aggiunto</th>
              <th className="w-10 p-3"></th>
            </tr>
          </thead>
          <tbody>
            {members.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-6 text-center text-text-muted">
                  {showArchived ? "Nessun membro archiviato." : "Nessun membro attivo."}
                </td>
              </tr>
            ) : (
              members.map((m) => {
                const isMe = m.userId === currentUserId;
                return (
                  <tr
                    key={m.userId}
                    className={`border-b border-border/60 last:border-0 hover:bg-surface-muted ${
                      m.isArchived ? "opacity-60" : ""
                    }`}
                  >
                    <td className="p-3">
                      <div className="flex items-center gap-2">
                        <UserIcon className="h-3.5 w-3.5 text-text-muted" />
                        <span className="text-text">{m.email ?? "—"}</span>
                        {isMe && (
                          <span className="rounded-full border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium uppercase text-primary">
                            tu
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3">
                      <Badge variant={ROLE_VARIANTS[m.role] ?? "outline"}>
                        {ROLE_LABELS[m.role] ?? m.role}
                      </Badge>
                    </td>
                    <td className="p-3 text-xs text-text-muted">
                      {m.requiresMfa ? (
                        <span
                          className="inline-flex items-center gap-1"
                          title="Attivazione prevista a breve"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" /> prevista
                        </span>
                      ) : (
                        <span className="opacity-60">—</span>
                      )}
                    </td>
                    <td className="p-3 text-xs text-text-muted">{formatDate(m.createdAt)}</td>
                    <td className="p-3 text-right">
                      {canManage && !isMe && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              className="rounded p-1 text-text-muted hover:bg-surface-muted"
                              aria-label={`Azioni per ${m.email}`}
                              disabled={busyId === m.userId}
                            >
                              <MoreVertical className="h-4 w-4" />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-52">
                            <DropdownMenuItem onSelect={() => setEditing(m)}>
                              <Pencil className="mr-2 h-4 w-4" /> Cambia ruolo
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            {m.isArchived ? (
                              <DropdownMenuItem onSelect={() => handleRestore(m)}>
                                <ArchiveRestore className="mr-2 h-4 w-4" /> Ripristina
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem
                                onSelect={() => handleArchive(m)}
                                className="text-danger focus:text-danger"
                              >
                                <Archive className="mr-2 h-4 w-4" /> Archivia
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {editing && (
        <RoleEditDialog
          member={editing}
          onClose={() => setEditing(null)}
          onError={setError}
          onSuccess={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}

function RoleEditDialog({
  member,
  onClose,
  onSuccess,
  onError,
}: {
  member: TeamMember;
  onClose: () => void;
  onSuccess: () => void;
  onError: (msg: string) => void;
}) {
  const [role, setRole] = useState<Role>(member.role);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (role === member.role) {
      onClose();
      return;
    }
    setSubmitting(true);
    try {
      await updateMemberRole(member.userId, role);
      onSuccess();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Errore aggiornamento ruolo");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-md rounded-xl border border-border bg-surface p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2
          className="mb-1 text-xl font-bold text-text"
          style={{ fontFamily: "var(--font-bricolage)" }}
        >
          Cambia ruolo
        </h2>
        <p className="mb-4 text-xs text-text-muted">{member.email}</p>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            {(["owner", "editor"] as Role[]).map((r) => (
              <label
                key={r}
                className={`flex cursor-pointer items-start gap-3 rounded-md border p-3 transition-colors ${
                  role === r
                    ? "border-primary bg-primary/5"
                    : "border-border hover:bg-surface-muted"
                }`}
              >
                <input
                  type="radio"
                  name="role"
                  value={r}
                  checked={role === r}
                  onChange={() => setRole(r)}
                  className="mt-0.5"
                />
                <div>
                  <div className="text-sm font-medium text-text">{ROLE_LABELS[r]}</div>
                  <div className="text-xs text-text-muted">
                    {r === "owner"
                      ? "Accesso completo. Approvazione contenuti, gestione team, audit. Richiede MFA."
                      : "Genera, programma, pubblica, edita brand kit. Non approva ne gestisce marchi/team."}
                  </div>
                </div>
              </label>
            ))}
          </div>
          {role === "owner" && member.role !== "owner" && (
            <p className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
              Attenzione: promuovere a Owner setta requires_mfa=true.
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-md px-3 py-1.5 text-sm text-text-muted hover:bg-surface-muted disabled:opacity-50"
            >
              Annulla
            </button>
            <button
              type="submit"
              disabled={submitting || role === member.role}
              className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-50"
            >
              {submitting ? "Salvo…" : "Conferma"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
