// Blocco AP (M13 extension) — Meta Ads config & repo.
//
// Tiene insieme:
//  - tetti e stop globale a livello ORGANIZZAZIONE
//    (organizations.ads_single_campaign_cap_cents,
//     organizations.ads_max_duration_days,
//     organizations.ads_global_stop_enabled)
//  - zona consentita per MARCHIO
//    (brands.ads_geo_mode, ads_geo_radius_max_km, ads_geo_center_lat/lng,
//     ads_geo_only_residents)
//  - selezione dell'ad account per marchio (persistita come ad_account_id
//    nel blob credentials di brand_social_accounts platform='facebook' —
//    non serve una nuova migrazione)
//
// Tenant-scoped su organization_id. Usato dai server actions in actions.ts
// e dal publisher meta-ads che arrivera' con AP-3.

import { getAdminClient } from "@/lib/db/admin";

export type AdsOrgConfig = {
  organizationId: string;
  singleCampaignCapCents: number;
  maxDurationDays: number;
  globalStopEnabled: boolean;
  globalStopAt: string | null;
  globalStopReason: string | null;
  // Blocco AS: flag "app Meta in Live mode". Finche' e' false, il core
  // publisher blocca ogni pubblicazione (il post sarebbe invisibile al
  // pubblico perche' l'app Meta e' in Development mode).
  metaAppLiveMode: boolean;
  metaAppLiveModeUpdatedAt: string | null;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToAdsOrgConfig(row: any): AdsOrgConfig {
  return {
    organizationId: row.id,
    singleCampaignCapCents: Number(row.ads_single_campaign_cap_cents ?? 15000),
    maxDurationDays: Number(row.ads_max_duration_days ?? 14),
    globalStopEnabled: Boolean(row.ads_global_stop_enabled),
    globalStopAt: row.ads_global_stop_at ?? null,
    globalStopReason: row.ads_global_stop_reason ?? null,
    metaAppLiveMode: Boolean(row.meta_app_live_mode),
    metaAppLiveModeUpdatedAt: row.meta_app_live_mode_updated_at ?? null,
  };
}

export async function getAdsOrgConfig(organizationId: string): Promise<AdsOrgConfig> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("organizations")
    .select(
      "id, ads_single_campaign_cap_cents, ads_max_duration_days, ads_global_stop_enabled, ads_global_stop_at, ads_global_stop_reason, meta_app_live_mode, meta_app_live_mode_updated_at",
    )
    .eq("id", organizationId)
    .maybeSingle();
  if (error) throw new Error(`getAdsOrgConfig: ${error.message}`);
  if (!data) throw new Error(`Organizzazione ${organizationId} non trovata`);
  return rowToAdsOrgConfig(data);
}

export type UpdateAdsOrgConfigInput = {
  organizationId: string;
  singleCampaignCapCents?: number;
  maxDurationDays?: number;
};

export async function updateAdsOrgConfig(
  input: UpdateAdsOrgConfigInput,
): Promise<AdsOrgConfig> {
  const patch: Record<string, unknown> = {};
  if (input.singleCampaignCapCents !== undefined) {
    if (!Number.isInteger(input.singleCampaignCapCents) || input.singleCampaignCapCents < 0) {
      throw new Error("Tetto singola campagna: deve essere un intero >= 0 (in cents).");
    }
    // Cap duro assoluto 1000€ per singola sponsorizzata: oltre, serve
    // un intervento umano sul capitolato, non modifica da UI.
    if (input.singleCampaignCapCents > 100_000) {
      throw new Error("Tetto singola campagna troppo alto (max 1000,00 € per singola sponsorizzata).");
    }
    patch["ads_single_campaign_cap_cents"] = input.singleCampaignCapCents;
  }
  if (input.maxDurationDays !== undefined) {
    if (
      !Number.isInteger(input.maxDurationDays)
      || input.maxDurationDays < 1
      || input.maxDurationDays > 30
    ) {
      throw new Error("Durata massima: intero tra 1 e 30 giorni.");
    }
    patch["ads_max_duration_days"] = input.maxDurationDays;
  }
  if (Object.keys(patch).length === 0) {
    return getAdsOrgConfig(input.organizationId);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("organizations")
    .update(patch)
    .eq("id", input.organizationId)
    .select(
      "id, ads_single_campaign_cap_cents, ads_max_duration_days, ads_global_stop_enabled, ads_global_stop_at, ads_global_stop_reason, meta_app_live_mode, meta_app_live_mode_updated_at",
    )
    .single();
  if (error) throw new Error(`updateAdsOrgConfig: ${error.message}`);
  return rowToAdsOrgConfig(data);
}

/**
 * STOP globale sponsorizzate. Quando on:
 *  - il publisher rifiuta di creare nuove campagne
 *  - un batch separato (AP-5) mette in PAUSED le campagne attive
 *  - l'UI mostra banner rosso in testa alla pagina Sponsorizzazioni
 */
export async function setAdsGlobalStop(input: {
  organizationId: string;
  enabled: boolean;
  reason?: string | null;
}): Promise<AdsOrgConfig> {
  const patch: Record<string, unknown> = {
    ads_global_stop_enabled: input.enabled,
    ads_global_stop_at: input.enabled ? new Date().toISOString() : null,
    ads_global_stop_reason: input.enabled ? (input.reason ?? null) : null,
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("organizations")
    .update(patch)
    .eq("id", input.organizationId)
    .select(
      "id, ads_single_campaign_cap_cents, ads_max_duration_days, ads_global_stop_enabled, ads_global_stop_at, ads_global_stop_reason, meta_app_live_mode, meta_app_live_mode_updated_at",
    )
    .single();
  if (error) throw new Error(`setAdsGlobalStop: ${error.message}`);
  return rowToAdsOrgConfig(data);
}

/**
 * Blocco AS: setta il flag "app Meta in Live mode". Finche' false, il core
 * publisher blocca ogni pubblicazione (post invisibile al pubblico perche'
 * l'app e' in Development). L'Owner lo accende dopo App Review completata.
 */
export async function setMetaAppLiveMode(input: {
  organizationId: string;
  enabled: boolean;
}): Promise<AdsOrgConfig> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("organizations")
    .update({
      meta_app_live_mode: input.enabled,
      meta_app_live_mode_updated_at: new Date().toISOString(),
    })
    .eq("id", input.organizationId)
    .select(
      "id, ads_single_campaign_cap_cents, ads_max_duration_days, ads_global_stop_enabled, ads_global_stop_at, ads_global_stop_reason, meta_app_live_mode, meta_app_live_mode_updated_at",
    )
    .single();
  if (error) throw new Error(`setMetaAppLiveMode: ${error.message}`);
  return rowToAdsOrgConfig(data);
}

// ────────────────────────────────────────────────────────────────────────
// Zona consentita per marchio
// ────────────────────────────────────────────────────────────────────────

export type AdsGeoMode = "sm_only" | "sm_radius";

export type BrandAdsGeo = {
  brandId: string;
  mode: AdsGeoMode;
  radiusMaxKm: number;
  centerLat: number | null;
  centerLng: number | null;
  onlyResidents: boolean;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function rowToBrandAdsGeo(row: any): BrandAdsGeo {
  return {
    brandId: row.id,
    mode: (row.ads_geo_mode as AdsGeoMode) ?? "sm_only",
    radiusMaxKm: Number(row.ads_geo_radius_max_km ?? 15),
    centerLat: row.ads_geo_center_lat !== null && row.ads_geo_center_lat !== undefined
      ? Number(row.ads_geo_center_lat)
      : null,
    centerLng: row.ads_geo_center_lng !== null && row.ads_geo_center_lng !== undefined
      ? Number(row.ads_geo_center_lng)
      : null,
    onlyResidents: Boolean(row.ads_geo_only_residents),
  };
}

export async function getBrandAdsGeo(
  organizationId: string,
  brandId: string,
): Promise<BrandAdsGeo | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("brands")
    .select(
      "id, ads_geo_mode, ads_geo_radius_max_km, ads_geo_center_lat, ads_geo_center_lng, ads_geo_only_residents",
    )
    .eq("organization_id", organizationId)
    .eq("id", brandId)
    .maybeSingle();
  if (error) throw new Error(`getBrandAdsGeo: ${error.message}`);
  return data ? rowToBrandAdsGeo(data) : null;
}

export type UpdateBrandAdsGeoInput = {
  organizationId: string;
  brandId: string;
  mode?: AdsGeoMode;
  radiusMaxKm?: number;
  centerLat?: number | null;
  centerLng?: number | null;
  onlyResidents?: boolean;
};

export async function updateBrandAdsGeo(
  input: UpdateBrandAdsGeoInput,
): Promise<BrandAdsGeo | null> {
  const patch: Record<string, unknown> = {};
  if (input.mode !== undefined) {
    if (input.mode !== "sm_only" && input.mode !== "sm_radius") {
      throw new Error("Modalita' zona non valida (atteso sm_only o sm_radius).");
    }
    patch["ads_geo_mode"] = input.mode;
  }
  if (input.radiusMaxKm !== undefined) {
    if (!Number.isFinite(input.radiusMaxKm) || input.radiusMaxKm < 1 || input.radiusMaxKm > 40) {
      throw new Error("Raggio massimo: numero intero 1..40 km.");
    }
    patch["ads_geo_radius_max_km"] = Math.round(input.radiusMaxKm);
  }
  if (input.centerLat !== undefined) {
    if (input.centerLat !== null && (input.centerLat < -90 || input.centerLat > 90)) {
      throw new Error("Latitudine fuori range (-90..90).");
    }
    patch["ads_geo_center_lat"] = input.centerLat;
  }
  if (input.centerLng !== undefined) {
    if (input.centerLng !== null && (input.centerLng < -180 || input.centerLng > 180)) {
      throw new Error("Longitudine fuori range (-180..180).");
    }
    patch["ads_geo_center_lng"] = input.centerLng;
  }
  if (input.onlyResidents !== undefined) {
    patch["ads_geo_only_residents"] = input.onlyResidents;
  }
  if (Object.keys(patch).length === 0) {
    return getBrandAdsGeo(input.organizationId, input.brandId);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("brands")
    .update(patch)
    .eq("organization_id", input.organizationId)
    .eq("id", input.brandId)
    .select(
      "id, ads_geo_mode, ads_geo_radius_max_km, ads_geo_center_lat, ads_geo_center_lng, ads_geo_only_residents",
    )
    .maybeSingle();
  if (error) {
    // 23514 = check_violation (es. sm_radius senza center lat/lng)
    if (error.code === "23514") {
      throw new Error(
        "Zona 'SM + raggio' richiede latitudine e longitudine del punto vendita: compila il centro prima di salvare.",
      );
    }
    throw new Error(`updateBrandAdsGeo: ${error.message}`);
  }
  return data ? rowToBrandAdsGeo(data) : null;
}

/**
 * Valida un targeting proposto contro la zona consentita del marchio.
 * Ritorna oggetto con ok:true o ok:false+motivo. NON throw — il caller
 * (publisher o server action) decide se abortire.
 *
 * Regole:
 *  - mode='sm_only': ammesso solo countries=["SM"] senza raggio.
 *  - mode='sm_radius': ammesso countries=["SM"] + un singolo custom_location
 *    con lat/lng = centro del brand ± piccola tolleranza e radius <= radiusMaxKm.
 *  - onlyResidents=true → location_types deve essere esattamente ["home"];
 *    false → ammesso ["home","recent"] oppure ["home"].
 */
export type ProposedTargeting = {
  countries: string[];
  customLocation?: { lat: number; lng: number; radiusKm: number };
  locationTypes: Array<"home" | "recent" | "travel_in" | "recent_in">;
};

export type TargetingValidation =
  | { ok: true }
  | { ok: false; error: string };

export function validateTargetingAgainstBrandZone(
  targeting: ProposedTargeting,
  zone: BrandAdsGeo,
): TargetingValidation {
  // Countries: deve essere esattamente ["SM"] (San Marino) in ogni modalita'.
  const normCountries = targeting.countries.map((c) => c.toUpperCase());
  if (normCountries.length !== 1 || normCountries[0] !== "SM") {
    return {
      ok: false,
      error: `Target paese consentito: solo San Marino (SM). Richiesto: ${normCountries.join(",")}.`,
    };
  }
  // Location types.
  const normTypes = new Set(targeting.locationTypes);
  if (zone.onlyResidents) {
    if (normTypes.size !== 1 || !normTypes.has("home")) {
      return {
        ok: false,
        error: "Per questo marchio e' consentito solo target residenti (location_types = ['home']).",
      };
    }
  } else {
    for (const t of normTypes) {
      if (t !== "home" && t !== "recent") {
        return {
          ok: false,
          error: `Location type '${t}' non consentito (ammessi: home, recent).`,
        };
      }
    }
  }
  // Modalita' sm_only: no custom_location.
  if (zone.mode === "sm_only") {
    if (targeting.customLocation) {
      return {
        ok: false,
        error: "Marchio in modalita' 'Solo San Marino': targeting con raggio non consentito.",
      };
    }
    return { ok: true };
  }
  // Modalita' sm_radius: custom_location richiesto, radius <= max, center = brand ± tolleranza.
  if (!targeting.customLocation) {
    return {
      ok: false,
      error: "Marchio in modalita' 'SM + raggio': serve un centro e un raggio.",
    };
  }
  if (zone.centerLat === null || zone.centerLng === null) {
    return {
      ok: false,
      error: "Centro del marchio non impostato: compila lat/lng nelle Impostazioni marchio prima di sponsorizzare.",
    };
  }
  const { lat, lng, radiusKm } = targeting.customLocation;
  // Tolleranza: 0.001° ~= 100m. Il centro deve matchare quello del brand.
  if (Math.abs(lat - zone.centerLat) > 0.001 || Math.abs(lng - zone.centerLng) > 0.001) {
    return {
      ok: false,
      error: "Il centro del targeting non corrisponde al centro del marchio: non modificabile da UI.",
    };
  }
  if (!Number.isFinite(radiusKm) || radiusKm < 1 || radiusKm > zone.radiusMaxKm) {
    return {
      ok: false,
      error: `Raggio ${radiusKm} km fuori range (ammesso 1..${zone.radiusMaxKm} km per questo marchio).`,
    };
  }
  return { ok: true };
}

// ────────────────────────────────────────────────────────────────────────
// Ad account selezionato per marchio (persistito dentro brand_social_accounts
// credentials — niente nuova tabella).
// ────────────────────────────────────────────────────────────────────────

export type BrandAdAccount = {
  brandId: string;
  adAccountId: string; // formato "act_123456"
  adAccountName: string | null;
  currency: string; // ISO 4217
  // Status Meta: 1=ACTIVE, altri valori = inattivo.
  accountStatus: number;
  // true se ha funding_source (metodo di pagamento).
  hasPaymentMethod: boolean;
  timezoneName: string | null;
  linkedAt: string | null;
};

/**
 * Lettura dall'eventuale blob credentials della riga facebook. Non espone
 * il page_access_token — il caller legge quello tramite il canale esistente.
 */
export async function getBrandAdAccount(
  organizationId: string,
  brandId: string,
): Promise<BrandAdAccount | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data, error } = await admin
    .from("brand_social_accounts")
    .select("credentials, updated_at")
    .eq("organization_id", organizationId)
    .eq("brand_id", brandId)
    .eq("platform", "facebook")
    .maybeSingle();
  if (error) throw new Error(`getBrandAdAccount: ${error.message}`);
  const creds = (data?.credentials ?? {}) as Record<string, unknown>;
  const id = typeof creds["ad_account_id"] === "string" ? (creds["ad_account_id"] as string) : null;
  if (!id) return null;
  return {
    brandId,
    adAccountId: id,
    adAccountName:
      typeof creds["ad_account_name"] === "string" ? (creds["ad_account_name"] as string) : null,
    currency:
      typeof creds["ad_account_currency"] === "string"
        ? (creds["ad_account_currency"] as string)
        : "EUR",
    accountStatus: Number(creds["ad_account_status"] ?? 0),
    hasPaymentMethod: Boolean(creds["ad_account_has_payment_method"]),
    timezoneName:
      typeof creds["ad_account_timezone"] === "string"
        ? (creds["ad_account_timezone"] as string)
        : null,
    linkedAt:
      typeof creds["ad_account_linked_at"] === "string"
        ? (creds["ad_account_linked_at"] as string)
        : null,
  };
}

/**
 * Salva/aggiorna l'ad_account scelto per il marchio nel blob credentials
 * di brand_social_accounts(platform='facebook'). La riga facebook DEVE
 * gia' esistere (OAuth gia' completato) — altrimenti errore.
 */
export async function setBrandAdAccount(input: {
  organizationId: string;
  brandId: string;
  adAccountId: string;
  adAccountName: string | null;
  currency: string;
  accountStatus: number;
  hasPaymentMethod: boolean;
  timezoneName: string | null;
  updatedBy: string | null;
}): Promise<void> {
  if (!/^act_\d+$/.test(input.adAccountId)) {
    throw new Error(`Ad account id non valido: atteso formato "act_<cifre>", ricevuto ${input.adAccountId}.`);
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data: existing, error: readErr } = await admin
    .from("brand_social_accounts")
    .select("id, credentials")
    .eq("organization_id", input.organizationId)
    .eq("brand_id", input.brandId)
    .eq("platform", "facebook")
    .maybeSingle();
  if (readErr) throw new Error(`setBrandAdAccount read: ${readErr.message}`);
  if (!existing) {
    throw new Error(
      "Nessuna Pagina Facebook collegata al marchio: collega prima la Pagina in Impostazioni → Account social.",
    );
  }
  const creds = ((existing.credentials as Record<string, unknown>) ?? {});
  const nextCreds: Record<string, unknown> = {
    ...creds,
    ad_account_id: input.adAccountId,
    ad_account_name: input.adAccountName,
    ad_account_currency: input.currency,
    ad_account_status: input.accountStatus,
    ad_account_has_payment_method: input.hasPaymentMethod,
    ad_account_timezone: input.timezoneName,
    ad_account_linked_at: new Date().toISOString(),
  };
  const { error } = await admin
    .from("brand_social_accounts")
    .update({
      credentials: nextCreds,
      updated_by: input.updatedBy,
      updated_at: new Date().toISOString(),
    })
    .eq("id", existing.id);
  if (error) throw new Error(`setBrandAdAccount update: ${error.message}`);
}

/**
 * Rimuove l'ad_account dal blob credentials senza toccare page_access_token.
 */
export async function unsetBrandAdAccount(input: {
  organizationId: string;
  brandId: string;
  updatedBy: string | null;
}): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = getAdminClient() as any;
  const { data: existing, error: readErr } = await admin
    .from("brand_social_accounts")
    .select("id, credentials")
    .eq("organization_id", input.organizationId)
    .eq("brand_id", input.brandId)
    .eq("platform", "facebook")
    .maybeSingle();
  if (readErr) throw new Error(`unsetBrandAdAccount read: ${readErr.message}`);
  if (!existing) return;
  const creds = ((existing.credentials as Record<string, unknown>) ?? {});
  const nextCreds: Record<string, unknown> = { ...creds };
  for (const k of [
    "ad_account_id",
    "ad_account_name",
    "ad_account_currency",
    "ad_account_status",
    "ad_account_has_payment_method",
    "ad_account_timezone",
    "ad_account_linked_at",
  ]) {
    delete nextCreds[k];
  }
  const { error } = await admin
    .from("brand_social_accounts")
    .update({
      credentials: nextCreds,
      updated_by: input.updatedBy,
      updated_at: new Date().toISOString(),
    })
    .eq("id", existing.id);
  if (error) throw new Error(`unsetBrandAdAccount update: ${error.message}`);
}
