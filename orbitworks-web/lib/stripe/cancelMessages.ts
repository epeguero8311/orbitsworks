// Cancel dialog text (docs/custom-card-plan.md, Phase A). Pure, ASCII only.

export const FREE_PLAN_CAP = 8;

function endsOnText(periodEndMs: number | null): string {
  if (periodEndMs === null) return "at the end of this billing period";
  const d = new Date(periodEndMs);
  return `on ${d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
}

export function cancelStep1Message(preview: { immediate: boolean; periodEndMs: number | null } | null): string {
  if (preview?.immediate) {
    return "Your subscription has no paid period running, so it ends now and your company moves to the free plan (8 employees). This is not final yet - you'll get one more chance to confirm.";
  }
  return `You keep your current plan until it ends ${endsOnText(preview?.periodEndMs ?? null)}. After that you won't be charged again and your company moves to the free plan (8 employees). This is not final yet - you'll get one more chance to confirm.`;
}

export function cancelStep2Message(
  preview: { immediate: boolean; periodEndMs: number | null } | null,
  activeEmployeeCount: number
): string {
  const over = activeEmployeeCount - FREE_PLAN_CAP;
  if (preview?.immediate) {
    return over > 0
      ? `This ends your subscription now. You have ${activeEmployeeCount} active employees - ${over} will be automatically deactivated, non-supervisors first.`
      : "This ends your subscription now and moves your company to the free plan.";
  }
  const when = endsOnText(preview?.periodEndMs ?? null);
  return over > 0
    ? `Your plan ends ${when}. The free plan allows 8 active employees and you have ${activeEmployeeCount}, so next you'll pick the ${over} to deactivate then. Nobody is deactivated now.`
    : `Your plan ends ${when} and your company moves to the free plan. You won't be charged again. You can keep your subscription any time before then.`;
}

export function endsOnLabel(periodEndMs: number | null): string | null {
  if (periodEndMs === null) return null;
  return new Date(periodEndMs).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
