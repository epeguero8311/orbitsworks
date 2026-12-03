import { z } from "zod";
import { PERMISSION_KEYS, UNASSIGNED_SITE } from "./adminAccessModel";

// Same shapes as the website's lib/validators/adminAccess.ts - keep in sync.
export const MAX_ADMIN_SITES = 500;

// Scheduling V1: permission keys an older website build doesn't send.
export const LATE_PERMISSION_KEYS: readonly (typeof PERMISSION_KEYS)[number][] = ["scheduling"];

export const setAdminAccessSchema = z.object({
  targetUid: z.string().trim().min(1).max(128),
  level: z.enum(["full", "admin"]),
  sites: z.union([
    z.literal("all"),
    z
      .array(z.string().trim().min(1).max(200))
      .max(MAX_ADMIN_SITES)
      .refine((s) => new Set(s).size === s.length),
  ]),
  // Keys added after a website build shipped may be missing from an older
  // client's payload: those read as false instead of refusing the save, so
  // deploy order (functions vs website) doesn't matter.
  permissions: z.object(
    Object.fromEntries(
      PERMISSION_KEYS.map((k) => [k, LATE_PERMISSION_KEYS.includes(k) ? z.boolean().default(false) : z.boolean()])
    ) as Record<(typeof PERMISSION_KEYS)[number], z.ZodBoolean>
  ),
});

export const setSiteAdminsSchema = z.object({
  siteId: z.string().trim().min(1).max(200).refine((s) => s !== UNASSIGNED_SITE),
  adminUids: z.array(z.string().trim().min(1).max(128)).max(200),
});
