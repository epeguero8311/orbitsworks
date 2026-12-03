"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import TempLinkPanel from "@/components/crewAccess/TempLinkPanel";
import JoinCodesSection from "@/components/dashboard/sites/JoinCodesSection";
import { useAdminAccess } from "@/lib/hooks/useAdminAccess";

export type CrewAccessTab = "temp-link" | "crew-onboarding";

// Hotfix 12/03 (7B): each tab only for the permission its server path
// checks - temp links = Approve hours (D20), QR / crew codes = Create / edit
// employees (4A). The menu hides Crew Access when neither applies.
const TABS: { id: CrewAccessTab; label: string; perm: "approveHours" | "employees" }[] = [
  { id: "temp-link", label: "Temporary clock-in link", perm: "approveHours" },
  { id: "crew-onboarding", label: "Crew onboarding", perm: "employees" },
];

// The tab lives in the URL (?tab=...) so each part can be linked to.
// Anything unknown falls back to the temp link tab.
export default function CrewAccessTabs() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { can } = useAdminAccess();
  const tabs = TABS.filter((t) => can(t.perm));
  const wanted: CrewAccessTab = params.get("tab") === "crew-onboarding" ? "crew-onboarding" : "temp-link";
  const active: CrewAccessTab | null = tabs.some((t) => t.id === wanted) ? wanted : (tabs[0]?.id ?? null);

  function select(tab: CrewAccessTab) {
    router.replace(`${pathname}?tab=${tab}`, { scroll: false });
  }

  // The gray line is an inset shadow, not a border: a -mb-px overlap made
  // the bar overflow vertically and Windows showed a scroll arrow.
  return (
    <div className="mt-6">
      <div role="tablist" aria-label="Crew Access" className="flex gap-1 overflow-x-auto shadow-[inset_0_-1px_0_var(--gray-200)]">
        {tabs.map((tab) => {
          const selected = tab.id === active;
          return (
            <button
              key={tab.id}
              role="tab"
              id={`crew-access-tab-${tab.id}`}
              aria-selected={selected}
              aria-controls={`crew-access-panel-${tab.id}`}
              onClick={() => select(tab.id)}
              className={`shrink-0 border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
                selected ? "border-accent text-accent" : "border-transparent text-gray-600 hover:text-gray-950"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id={`crew-access-panel-${active}`}
        aria-labelledby={`crew-access-tab-${active}`}
        className="pt-6"
      >
        {active === "temp-link" ? (
          <TempLinkPanel />
        ) : active === "crew-onboarding" ? (
          <JoinCodesSection />
        ) : (
          <p className="text-sm text-gray-600">You don&apos;t have access to Crew Access. Ask the owner or a Full access admin.</p>
        )}
      </div>
    </div>
  );
}
