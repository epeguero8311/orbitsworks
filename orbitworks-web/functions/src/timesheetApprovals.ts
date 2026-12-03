import { HttpsError } from "firebase-functions/v2/https";
import { onCall } from "./lib/callable";
import { APPROVED_SESSION_MESSAGE, isApproved } from "./approvalLock";
import * as admin from "firebase-admin";
import { db, localDateKey } from "./shared";
import { resolveOvertimeFreezeFields } from "./overtimeFreeze";
import { loadAdminCaller, requirePermission, requireShiftSite, requireSite } from "./adminAccess";
import { MAX_BATCH_WRITES, chunk, failureReason, type BulkFailure, type BulkResult } from "./lib/bulk";
import { mapLimit } from "./lib/pool";

// Firestore batch writes cap at 500 operations - each approval here is one
// write, so this is also the max number of rows a single bulk-approve call
// can cover.
// Audit 12/02 (item 2): 250 rows per call (the client sends bigger
// selections in parts). Each row is up to 2 writes (approval + status
// edit), written in batches of at most 450 writes.
export const MAX_BULK_APPROVALS = 250;

export async function resolveApprovedByName(uid: string): Promise<string> {
  const callerSnap = await db.collection("users").doc(uid).get();
  if (callerSnap.exists) {
    const callerData = callerSnap.data() as { name?: string };
    if (callerData.name) return callerData.name;
  }
  return "Admin";
}

// Self-heal: the approval doc is normally created by onClockEventCreated
// right after the clock-in event, but that trigger is async and can lag
// behind a fast Approve click (or fail silently - it swallows its own
// errors). eventId IS the clock-in event's id, so we can rebuild the
// approval doc from that event directly instead of failing here.
export async function buildSelfHealData(
  callerCompanyId: string,
  eventId: string
): Promise<Record<string, unknown> | null> {
  const eventRef = db
    .collection("companies")
    .doc(callerCompanyId)
    .collection("clockEvents")
    .doc(eventId);
  const eventSnap = await eventRef.get();
  if (!eventSnap.exists) return null;

  const eventData = eventSnap.data() as {
    employeeId?: string;
    employeeName?: string;
    siteId?: string | null;
    siteName?: string;
    timestamp?: admin.firestore.Timestamp;
    type?: string;
  };
  if (eventData.type !== "in") return null;

  const ts: Date = eventData.timestamp ? eventData.timestamp.toDate() : new Date();
  return {
    employeeId: eventData.employeeId ?? "",
    employeeName: eventData.employeeName ?? "",
    date: localDateKey(ts),
    siteId: eventData.siteId ?? null,
    siteName: eventData.siteName ?? "",
    status: "pending",
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  };
}

// Approval trail (Emilio, Nov 29): every Pending <-> Approved change gets
// one append-only entry at timesheetApprovals/{id}/statusEdits (who, when,
// from -> to), written here only, in the same batch as the change. Read by
// the (i) next to the Approved/Pending tag in Session review.
function statusEditEntry(
  companyId: string,
  clockInEventId: string,
  status: "pending" | "approved",
  previousStatus: string,
  editedByUid: string,
  editedByName: string
): Record<string, unknown> {
  return {
    companyId,
    clockInEventId,
    status,
    previousStatus,
    editedByUid,
    editedByName,
    editedAt: admin.firestore.FieldValue.serverTimestamp(),
  };
}

function statusUpdateFields(
  status: "pending" | "approved",
  callerUid: string,
  approvedByName: string
): Record<string, unknown> {
  if (status === "approved") {
    return {
      status: "approved",
      approvedByUid: callerUid,
      approvedByName,
      approvedAt: admin.firestore.FieldValue.serverTimestamp(),
    };
  }
  return {
    status: "pending",
    approvedByUid: admin.firestore.FieldValue.delete(),
    approvedByName: admin.firestore.FieldValue.delete(),
    approvedAt: admin.firestore.FieldValue.delete(),
  };
}

// Automatic Break settings, snapshotted onto the approval doc the moment
// it's approved - so a later change to Export Settings can never move an
// already-approved session's hours (the client reads these frozen fields
// for an "approved" row instead of the company's live settings). Toggling
// back to pending clears them so a re-approval always re-stamps fresh.
async function resolveAutoBreakFields(
  companyId: string,
  status: "pending" | "approved"
): Promise<Record<string, unknown>> {
  if (status !== "approved") {
    return {
      autoBreakMinutesApplied: admin.firestore.FieldValue.delete(),
      autoBreakMinShiftHoursApplied: admin.firestore.FieldValue.delete(),
    };
  }
  const companySnap = await db.collection("companies").doc(companyId).get();
  const exportSettings = (companySnap.data()?.exportSettings ?? {}) as {
    automaticBreakMinutes?: number;
    minimumShiftHours?: number;
  };
  return {
    autoBreakMinutesApplied: exportSettings.automaticBreakMinutes ?? 0,
    autoBreakMinShiftHoursApplied: exportSettings.minimumShiftHours ?? 0,
  };
}

// The Job dropdown on the Approvals row only gets written to the approval
// doc at the moment a row is approved - toggling back to pending never
// touches it, so the picked job survives a pending<->approved toggle.
// jobId undefined means the caller didn't send one (leave the field alone);
// null or "" means "(Default)" was picked (clear it); a real id resolves
// the job's current name so the stored pair stays accurate even if the Job
// gets renamed later.
//
// Scheduling V1 Step 6 (decision 4): no job sent and none kept on the doc
// -> the clock-in's scheduledJobId is frozen here, so an approved session's
// job never follows a later shift edit. An explicit null stays the main job.
async function resolveJobFields(
  companyId: string,
  status: "pending" | "approved",
  jobId: string | null | undefined,
  freeze?: { eventId: string; approvalData: Record<string, unknown> | undefined }
): Promise<Record<string, unknown>> {
  if (status !== "approved") return {};
  if (jobId === undefined) {
    if (!freeze || freeze.approvalData?.jobId !== undefined) return {};
    const inSnap = await db.collection("companies").doc(companyId).collection("clockEvents").doc(freeze.eventId).get();
    const scheduled = inSnap.data()?.scheduledJobId;
    if (typeof scheduled !== "string" || !scheduled) return {};
    jobId = scheduled;
  }
  if (!jobId) {
    return { jobId: null, jobName: admin.firestore.FieldValue.delete() };
  }
  const jobSnap = await db.collection("companies").doc(companyId).collection("jobs").doc(jobId).get();
  if (!jobSnap.exists) {
    return { jobId: null, jobName: admin.firestore.FieldValue.delete() };
  }
  const jobData = jobSnap.data() as { name?: string };
  return { jobId, jobName: jobData.name ?? null };
}

// Simple pending <-> approved toggle on a session's timesheetApproval doc,
// keyed by that session's clock-in eventId. No reopen-with-reason gate -
// the admin agreed a plain toggle is enough here.
export const setApprovalStatus = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "approveHours" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "approveHours");
  const callerCompanyId = caller.companyId;

  const eventId = (request.data && request.data.eventId ? String(request.data.eventId) : "").trim();
  const status = request.data && request.data.status;
  const jobId: string | null | undefined =
    request.data && "jobId" in request.data
      ? request.data.jobId == null
        ? null
        : String(request.data.jobId)
      : undefined;
  if (!eventId || (status !== "pending" && status !== "approved")) {
    throw new HttpsError("invalid-argument", "eventId and a valid status are required.");
  }
  // Task 4: only shifts on the caller's sites (rule 1).
  await requireShiftSite(caller, eventId);

  const approvalRef = db
    .collection("companies")
    .doc(callerCompanyId)
    .collection("timesheetApprovals")
    .doc(eventId);
  const approvalSnap = await approvalRef.get();

  // Approved = locked (Nov 29): an approved session can only be set back to
  // Pending - no re-approve (that would re-freeze OT / change the job).
  if (status === "approved" && isApproved(approvalSnap.data())) {
    throw new HttpsError("failed-precondition", APPROVED_SESSION_MESSAGE);
  }

  if (!approvalSnap.exists) {
    const healData = await buildSelfHealData(callerCompanyId, eventId);
    if (!healData) {
      throw new HttpsError("not-found", "Timesheet approval not found.");
    }
    await approvalRef.set(healData);
  }

  const approvedByName = status === "approved" ? await resolveApprovedByName(request.auth.uid) : "";
  const editorName = approvedByName || (await resolveApprovedByName(request.auth.uid));
  const previousStatus = String(approvalSnap.exists ? approvalSnap.data()?.status ?? "pending" : "pending");
  const jobFields = await resolveJobFields(callerCompanyId, status, jobId, { eventId, approvalData: approvalSnap.data() });
  const autoBreakFields = await resolveAutoBreakFields(callerCompanyId, status);
  // Overtime (Task 1) rule 11: freeze this shift's OT (Overtime ON only).
  const overtimeFields = (
    await resolveOvertimeFreezeFields(
      callerCompanyId,
      status,
      [eventId],
      jobId !== undefined ? new Map([[eventId, jobId]]) : new Map()
    )
  ).get(eventId) ?? {
    overtimeApplied: admin.firestore.FieldValue.delete(),
  };
  const writeBatch = db.batch();
  writeBatch.update(approvalRef, {
    ...statusUpdateFields(status, request.auth.uid, approvedByName),
    ...jobFields,
    ...autoBreakFields,
    ...overtimeFields,
  });
  if (previousStatus !== status) {
    writeBatch.create(
      approvalRef.collection("statusEdits").doc(),
      statusEditEntry(callerCompanyId, eventId, status, previousStatus, request.auth.uid, editorName)
    );
  }
  await writeBatch.commit();

  return { success: true };
});

// Same toggle as setApprovalStatus, but for many sessions at once - the
// Approvals table's "Approve All" action on a bulk selection. Every
// approval doc is written in a single Firestore batch so the set either
// all lands or none does, instead of N independent calls that could
// partially fail under load.
export const setApprovalStatusBulk = onCall({ timeoutSeconds: 120 }, async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "approveHours" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "approveHours");
  const callerCompanyId = caller.companyId;

  const eventIds: string[] = Array.isArray(request.data?.eventIds)
    ? Array.from(new Set(request.data.eventIds.map((id: unknown) => String(id))))
    : [];
  const status = request.data && request.data.status;
  const jobIdByEventIdRaw: Record<string, unknown> =
    request.data && typeof request.data.jobIdByEventId === "object" && request.data.jobIdByEventId
      ? request.data.jobIdByEventId
      : {};
  if (eventIds.length === 0 || (status !== "pending" && status !== "approved")) {
    throw new HttpsError("invalid-argument", "eventIds and a valid status are required.");
  }
  if (eventIds.length > MAX_BULK_APPROVALS) {
    throw new HttpsError(
      "invalid-argument",
      `Cannot update more than ${MAX_BULK_APPROVALS} rows at once.`
    );
  }

  const approvalsRef = db.collection("companies").doc(callerCompanyId).collection("timesheetApprovals");
  const approvalRefs = eventIds.map((id) => approvalsRef.doc(id));
  const approvalSnaps = await Promise.all(approvalRefs.map((ref) => ref.get()));

  const healDataByEventId = new Map<string, Record<string, unknown>>();
  // Audit 12/02: a row with no approval and nothing to heal from is
  // reported as not-found (failed[]) instead of failing every row.
  const failed: BulkFailure[] = [];
  const missing = new Set<string>();
  await mapLimit(approvalSnaps, 10, async (snap, i) => {
    if (snap.exists) return;
    const healData = await buildSelfHealData(callerCompanyId, eventIds[i]);
    if (!healData) {
      missing.add(eventIds[i]);
      failed.push({ id: eventIds[i], reason: "not-found" });
      return;
    }
    healDataByEventId.set(eventIds[i], healData);
  });
  // Task 4: every row must be on one of the caller's sites (rule 1) -
  // nothing is written if any one isn't.
  approvalSnaps.forEach((snap, i) => {
    if (missing.has(eventIds[i])) return;
    const siteId = snap.exists
      ? (snap.data()?.siteId as string | null | undefined)
      : (healDataByEventId.get(eventIds[i])?.siteId as string | null | undefined);
    requireSite(caller, siteId ?? null);
  });

  const approvedByName = status === "approved" ? await resolveApprovedByName(request.auth.uid) : "";
  const editorName = approvedByName || (await resolveApprovedByName(request.auth.uid));
  const statusFields = statusUpdateFields(status, request.auth.uid, approvedByName);
  const editorUid = request.auth.uid;
  // Same status for every row in this batch, so the Auto Break snapshot
  // (unlike the per-row Job picks below) only needs resolving once.
  const autoBreakFields = await resolveAutoBreakFields(callerCompanyId, status);

  // Each row can have picked a different Job, so job fields are resolved
  // per event rather than once for the whole batch.
  const jobFieldsByEventId = new Map<string, Record<string, unknown>>();
  await mapLimit(eventIds, 10, async (eventId, i) => {
      if (missing.has(eventId)) return;
      const jobId = eventId in jobIdByEventIdRaw
        ? jobIdByEventIdRaw[eventId] == null
          ? null
          : String(jobIdByEventIdRaw[eventId])
        : undefined;
      jobFieldsByEventId.set(
        eventId,
        await resolveJobFields(callerCompanyId, status, jobId, { eventId, approvalData: approvalSnaps[i].data() })
      );
  });

  // Overtime (Task 1) rule 11: frozen OT per row, computed per
  // employee+week (one query per group, never per row).
  const jobIdOverrides = new Map<string, string | null>();
  for (const eventId of eventIds) {
    if (eventId in jobIdByEventIdRaw) {
      jobIdOverrides.set(eventId, jobIdByEventIdRaw[eventId] == null ? null : String(jobIdByEventIdRaw[eventId]));
    }
  }
  const writable = eventIds.filter((id) => !missing.has(id));
  const overtimeFieldsByEventId = await resolveOvertimeFreezeFields(callerCompanyId, status, writable, jobIdOverrides);

  // Rows in groups of at most MAX_BATCH_WRITES writes (2 per row at most);
  // a group that fails is reported, the others still land.
  const succeeded: string[] = [];
  const rowIndexes = eventIds.map((_, i) => i).filter((i) => !missing.has(eventIds[i]));
  for (const part of chunk(rowIndexes, Math.floor(MAX_BATCH_WRITES / 2))) {
    const batch = db.batch();
    const partIds = part.map((i) => eventIds[i]);
    for (const i of part) writeApprovalRow(batch, i);
    try {
      await batch.commit();
      succeeded.push(...partIds);
    } catch (err) {
      console.error("setApprovalStatusBulk: batch failed", { companyId: callerCompanyId, rows: partIds.length, err });
      for (const id of partIds) failed.push({ id, reason: failureReason(err) });
    }
  }

  const result: BulkResult = { succeeded, failed };
  return { success: failed.length === 0, count: succeeded.length, ...result };

  function writeApprovalRow(batch: admin.firestore.WriteBatch, i: number): void {
    const ref = approvalRefs[i];
    const eventId = eventIds[i];
    // Approved = locked (Nov 29): an already-approved row in an "Approve
    // all" selection is left exactly as it is (never re-frozen).
    if (status === "approved" && isApproved(approvalSnaps[i].data())) return;
    const healData = healDataByEventId.get(eventId);
    const updateFields = {
      ...statusFields,
      ...jobFieldsByEventId.get(eventId),
      ...autoBreakFields,
      // null = clear; a freshly self-healed doc has nothing to clear.
      ...(overtimeFieldsByEventId.get(eventId) ??
        (healData ? {} : { overtimeApplied: admin.firestore.FieldValue.delete() })),
    };
    if (healData) {
      batch.set(ref, { ...healData, ...updateFields });
    } else {
      batch.update(ref, updateFields);
    }
    const previousStatus = String(approvalSnaps[i].exists ? approvalSnaps[i].data()?.status ?? "pending" : "pending");
    if (previousStatus !== status) {
      batch.create(
        ref.collection("statusEdits").doc(),
        statusEditEntry(callerCompanyId, eventId, status, previousStatus, editorUid, editorName)
      );
    }
  }
});

// Deletes an entire work session (clock-in, optional break events, clock-out)
// plus its timesheetApproval doc, in one batch. eventIds must be the exact
// event ids that make up the session - the client already has these from
// pairing the events for display, so the server doesn't need to re-derive
// session boundaries itself. approvalId is the clock-in event's id (how
// timesheetApprovals docs are keyed). Irreversible - the modal confirming
// this on the client should make that unmistakable before calling.
export const deleteTimesheetSession = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }
  // Task 4: "approveHours" permission (server-side check).
  const caller = await loadAdminCaller(request);
  requirePermission(caller, "approveHours");
  const callerCompanyId = caller.companyId;

  const eventIds: string[] = Array.isArray(request.data?.eventIds)
    ? request.data.eventIds.map((id: unknown) => String(id))
    : [];
  const approvalId = (request.data && request.data.approvalId ? String(request.data.approvalId) : "").trim();

  if (eventIds.length === 0 || !approvalId) {
    throw new HttpsError("invalid-argument", "eventIds and approvalId are required.");
  }
  // Task 4: only shifts on the caller's sites (rule 1).
  await requireShiftSite(caller, approvalId);

  const eventsRef = db.collection("companies").doc(callerCompanyId).collection("clockEvents");
  const approvalRef = db
    .collection("companies")
    .doc(callerCompanyId)
    .collection("timesheetApprovals")
    .doc(approvalId);

  // Approved = locked (Nov 29): set it to Pending before deleting it.
  if (isApproved((await approvalRef.get()).data())) {
    throw new HttpsError("failed-precondition", APPROVED_SESSION_MESSAGE);
  }

  // Verify every event actually belongs to this company before deleting
  // anything - a batch has no read-then-check, so this happens up front.
  const eventSnaps = await Promise.all(eventIds.map((id) => eventsRef.doc(id).get()));
  const missing = eventSnaps.filter((snap) => !snap.exists);
  if (missing.length > 0) {
    throw new HttpsError("not-found", "One or more clock events in this session were not found.");
  }

  const batch = db.batch();
  eventIds.forEach((id) => batch.delete(eventsRef.doc(id)));
  batch.delete(approvalRef);
  await batch.commit();

  return { success: true };
});
