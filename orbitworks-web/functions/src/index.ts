export { createCompany, acceptInvite, acceptUpdatedTerms } from "./company";

export { sendInviteEmail, resendInviteEmail } from "./invites";

export {
  addEmployee,
  setEmployeeActive,
  deactivateEmployeesBulk,
  setEmployeeRole,
  setEmployeePinSupervisor,
  onEmployeeWrite,
  reassignEmployeeSubcontractor,
  deleteEmployee,
  deleteEmployeesBulk,
  backfillTotalEmployeeCount,
} from "./employees";

export { createEmployee } from "./createEmployee";
export { reserveEmployeePin } from "./employeeCreateExtras";

export { joinCompany } from "./joinCompany";

export { getJoinInfo } from "./getJoinInfo";

// Employee App email invites (Phase 3B).
export {
  createEmployeeInvite,
  onEmployeeInviteCreated,
  resendEmployeeInvite,
  revokeEmployeeInvite,
  removeEmployeeInvite,
} from "./employeeInvites";
export { getInviteInfo } from "./getInviteInfo";
export { acceptEmployeeInvite } from "./acceptEmployeeInvite";

export { updateEmployeeProfile } from "./updateEmployee";

export {
  setEmployeePin,
  backfillEmployeePins,
  verifyPin,
  getPinSyncTable,
  getEmployeePins,
} from "./pins";

export {
  onClockEventCreated,
  onClockEventPhotoAdded,
  correctClockEvent,
  reassignClockEvent,
  reassignClockSession,
  assignSessionSite,
  addManualTimestamp,
} from "./clockEvents";

export {
  setApprovalStatus,
  setApprovalStatusBulk,
  deleteTimesheetSession,
} from "./timesheetApprovals";

export { setShiftTip } from "./shiftTips";

export { setAdminAccess, setSiteAdmins, onJobSiteCreated, fillJobSiteCreator } from "./adminPermissions";
export { adminClockAction } from "./adminClockActions";
export { getShiftData } from "./shiftReads";
export { getScheduleBusy } from "./scheduleBusy";
export { onShiftWritten } from "./shiftJobMatch";
export { checkShiftNoShows } from "./shiftAlerts";

export {
  generateTempClockLink,
  listActiveTempClockLinks,
  listTempClockLinkHistory,
  revokeTempClockLink,
  getTempClockLinkInfo,
  redeemTempClockLink,
} from "./tempClockLinks";

export { geocodeJobSiteAddress } from "./geocoding";

export {
  checkPeriodicAlerts,
  cleanupRetainedEmployeePhotos,
  onEmployeeUpdateAlertDismissed,
} from "./alerts";

export { onEmployeePhotoWrite } from "./rekognition";

export { syncEmployeeAppConfig, backfillEmployeeAppConfig } from "./employeeAppConfig";

export { syncEmployeeSelfView } from "./employeeSelfView";

export { employeeClockPunch, getEmployeeHomeSite, getMyPin, getMyPinVerifier } from "./employeeClock";

// Task 5: Kiosk mode (shared wall tablet, Pro).
export { getKioskPinTable, kioskPunch, checkKioskUnlock, renameKioskDevice, createKioskExitKey } from "./kiosk";
// Punch capture fix (12/06): attach a photo to a punch recorded without it.
export { attachClockPhoto } from "./attachClockPhoto";
export { reportAppVersion } from "./appVersions";

export { runAutoClockOut } from "./autoClockOut";

export {
  cleanupClockEventPhotos,
  cleanupDeactivatedEmployeePhotos,
  cleanupCanceledCompanyPhotos,
} from "./biometricRetention";
export { removeEmployeePhoto } from "./facePhotos";

// Employee App Phase 7: the employee's own push token + alerts cleanup.
export { registerEmployeePushToken, clearEmployeePushToken, cleanupEmployeeAlerts } from "./employeeAlerts";

// Employee App Phase 8: leaving the job site (Pro, flag only) + the
// location consent asked before Always location.
export {
  recordSiteExit,
  getShiftFence,
  cleanupSiteExitLocations,
  getLocationConsent,
  acceptLocationConsent,
} from "./employeeSiteExits";

// Phase 9: dismiss a possible-duplicate flag (Employees page).
export { dismissDuplicateFlag } from "./employeeDuplicates";
export { deleteMyEmployeeAccount } from "./employeeAccount";
// RC1 follow-up: the phone reports an unsent punch/comment the employee removed.
export { reportRemovedItem } from "./employeeRemovedItems";

// Custom card plans (docs/custom-card-plan.md, Phase B).
export { onCustomPlanPriceChange } from "./customPlanPrice";
export { cancelLongUnpaid } from "./unpaidCancel";
