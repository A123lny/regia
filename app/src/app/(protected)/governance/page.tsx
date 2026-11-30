import type { Metadata } from "next";

export const metadata: Metadata = { title: "Regole" };

// M13 Governance — regole autonomia + prodotti sconto vietato.

import { notFound } from "next/navigation";
import { ShieldCheck, ShieldAlert, Ban, UserCheck, Zap } from "lucide-react";
import { getSessionOrRedirect } from "@/lib/auth/session";
import { hasCapability } from "@/lib/auth/permissions";
import {
  listAutonomyRules,
  listAllProductsWithDiscountFlag,
} from "@/modules/m13-governance/public";
import { listRobotAccess } from "@/modules/m14-robot-assistant/server";
import { HelpButton } from "@/components/help/help-button";
import { GovernanceClient } from "./governance-client";
import { RobotAccessSection } from "./robot-access-section";

export default async function GovernancePage() {
  const session = await getSessionOrRedirect();
  if (!hasCapability(session.role, "governance.read")) notFound();

  const [rules, products, robotAccess] = await Promise.all([
    listAutonomyRules(session.organizationId),
    listAllProductsWithDiscountFlag(session.organizationId),
    listRobotAccess(session.organizationId),
  ]);

  const canCrud = hasCapability(session.role, "governance.crud");
  const neverCount = rules.filter((r) => r.level === "never").length;
  const humanReviewCount = rules.filter((r) => r.level === "human_review").length;
  const autoCount = rules.filter((r) => r.level === "auto").length;
  const forbiddenProductCount = products.filter((p) => p.discountForbidden).length;

  return (
    <div className="space-y-6">
      <header>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-7 w-7 text-primary" />
            <h1
              className="text-3xl font-extrabold uppercase tracking-[0.04em] text-text"
              style={{ fontFamily: "var(--font-bricolage)" }}
            >
              Governance
            </h1>
          </div>
          <HelpButton pageKey="governance" />
        </div>
        <p className="mt-1 text-sm text-text-muted">
          Categorie dove l&apos;AI non decide mai da sola + vincoli commerciali fissi. Il codice
          blocca le regole marcate come applicate dal sistema; le altre sono documentazione
          operativa per l&apos;Owner.
        </p>
      </header>

      {/* KPI */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="rounded-xl border border-danger/30 bg-danger/5 p-4">
          <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-danger">
            <Ban className="h-3.5 w-3.5" /> Mai autonomo
          </div>
          <div
            className="mt-1 text-3xl font-bold text-text"
            style={{ fontFamily: "var(--font-bricolage)" }}
          >
            {neverCount}
          </div>
        </div>
        <div className="rounded-xl border border-warning/30 bg-warning/5 p-4">
          <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-warning">
            <UserCheck className="h-3.5 w-3.5" /> Approvazione umana
          </div>
          <div
            className="mt-1 text-3xl font-bold text-text"
            style={{ fontFamily: "var(--font-bricolage)" }}
          >
            {humanReviewCount}
          </div>
        </div>
        <div className="rounded-xl border border-success/30 bg-success/5 p-4">
          <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-success">
            <Zap className="h-3.5 w-3.5" /> Autonomo
          </div>
          <div
            className="mt-1 text-3xl font-bold text-text"
            style={{ fontFamily: "var(--font-bricolage)" }}
          >
            {autoCount}
          </div>
        </div>
        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-text-muted">
            <ShieldAlert className="h-3.5 w-3.5" /> Prodotti no-sconto
          </div>
          <div
            className="mt-1 text-3xl font-bold text-text"
            style={{ fontFamily: "var(--font-bricolage)" }}
          >
            {forbiddenProductCount}
          </div>
        </div>
      </div>

      <GovernanceClient rules={rules} products={products} canCrud={canCrud} />

      <RobotAccessSection rows={robotAccess} canCrud={canCrud} />
    </div>
  );
}
