// M04 Media — barrel SERVER-ONLY (RS-1 split).
// Qui vivono le funzioni che trascinano moduli nativi (resvg, harfbuzz) e
// non devono mai finire nel bundle client. Route handler e server actions
// importano da qui.

import "server-only";

export { renderTemplateToPng } from "./internal/templates/renderer";
export { getTemplateDefinition } from "./internal/templates/template-registry";

// Fal video jobs: query per bozza (usato da page.tsx bozza per mostrare
// badge "video in elaborazione" dopo reload) + endpoint server-only
// (webhook, cron, diagnostica force-retry).
export {
  getFalVideoJobById,
  getFalVideoJobByRequestId,
  getLatestFalVideoJobForDraft,
  listPendingFalVideoJobs,
  listPendingFalVideoJobsByOrg,
  listAllPendingFalVideoJobsByOrg,
  listFailedFalVideoJobsByOrg,
} from "./internal/fal-video-repo";
export type { FalVideoJobRow, FalVideoJobStatus } from "./internal/fal-video-repo";

// Core completamento job video: pollisce fal, scarica, salva, attacca al draft.
// Usato da webhook, cron recovery, diagnostica retry, auto-recover.
export { completeFalVideoJob } from "./internal/fal-video-core";

// Auto-recover: chiamabile dalle page SSR per completare al volo i job
// pending (fire-and-forget con after()). Non blocca il render.
import { after } from "next/server";
import { completeFalVideoJob } from "./internal/fal-video-core";
import { listAllPendingFalVideoJobsByOrg as _listPending } from "./internal/fal-video-repo";

export function autoRecoverPendingVideosForOrg(organizationId: string): void {
  // In background: non attendere i risultati, non bloccare il page render.
  after(async () => {
    try {
      const jobs = await _listPending(organizationId);
      if (jobs.length === 0) return;
      console.log("[auto-recover] pending videos", {
        organizationId,
        count: jobs.length,
      });
      for (const j of jobs) {
        try {
          await completeFalVideoJob(j.id);
        } catch (err) {
          console.warn("[auto-recover] single job failed", {
            jobId: j.id,
            err: err instanceof Error ? err.message : String(err),
          });
        }
      }
    } catch (err) {
      console.warn("[auto-recover] list pending failed", {
        err: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
