import { z } from "zod";
import type { EmployeeInviteDoc } from "../employeeInviteTypes";
import { employeeNameField } from "../joinCompanyValidators";
import { NAME_MAX_LENGTH } from "./nameLimits";

// The name an email invite signs up with. It comes from what the admin
// already entered, never from the phone:
//   existingEmployee  the row's live name. Website rule (1 to 100
//                     characters), since the row already exists.
//   newPerson         the name saved on the invite.
// null = nothing usable. For newPerson that means an invite sent before it
// stored a name, so the person types it.
const rowNameField = z.string().trim().min(1).max(NAME_MAX_LENGTH);

export function inviteName(
  invite: Pick<EmployeeInviteDoc, "kind"> & { employeeName?: unknown },
  row: { name?: unknown } | undefined
): string | null {
  const parsed = invite.kind === "existingEmployee" ? rowNameField.safeParse(row?.name) : employeeNameField.safeParse(invite.employeeName);
  return parsed.success ? parsed.data : null;
}
