import { z } from "zod";

// Holiday UI (docs/holiday-ui-plan.md): the Settings > Appearance toggle
// (top-level company field holidayUiEnabled, default OFF). firestore.rules
// checks it again (validCompanyHolidayUi).
export const holidayUiEnabledSchema = z.boolean();
