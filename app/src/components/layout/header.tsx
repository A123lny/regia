// Header globale. Server component minimale: logo + user menu.
// nome + logo piattaforma dinamici (white label).

import Link from "next/link";
import { MobileSidebar } from "@/components/layout/sidebar";
import { UserMenu } from "@/components/layout/user-menu";
import type { Role } from "@/lib/auth/permissions";

type BrandOption = { slug: string; displayName: string; color: string };

export async function Header({
  email,
  role,
  platformName = "Regìa",
  platformLogoUrl = null,
  brands = [],
  currentBrand = null,
}: {
  email: string;
  role: Role;
  organizationId: string;
  platformName?: string;
  platformLogoUrl?: string | null;
  brands?: BrandOption[];
  currentBrand?: string | null;
}) {
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-surface px-4">
      <div className="flex items-center gap-3">
        <MobileSidebar role={role} brands={brands} currentBrand={currentBrand} />
        {/* Blocco AW: nuovo logo Ciak + scritta. Se c'e' un logo custom
            caricato dall'Owner in "Aspetto piattaforma" (white label), ha
            la precedenza. */}
        <Link href="/oggi" className="flex items-center gap-2 text-text">
          {platformLogoUrl ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={platformLogoUrl}
                alt={`Logo ${platformName}`}
                className="h-7 w-auto object-contain"
              />
              <span
                className="text-lg font-extrabold uppercase tracking-[0.1em]"
                style={{ fontFamily: "var(--font-bricolage)" }}
              >
                {platformName}
              </span>
            </>
          ) : (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/brand/regia-simbolo.svg"
                alt=""
                aria-hidden="true"
                className="h-7 w-7"
              />
              <span
                className="text-lg font-extrabold"
                style={{ fontFamily: "var(--font-bricolage)", color: "#2C1810" }}
              >
                Regìa
              </span>
            </>
          )}
        </Link>
      </div>

      <UserMenu email={email} role={role} />
    </header>
  );
}
