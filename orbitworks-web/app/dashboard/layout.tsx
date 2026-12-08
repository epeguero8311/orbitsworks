"use client";

import { ReactNode, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { signOut } from "firebase/auth";
import { doc, onSnapshot } from "firebase/firestore";
import {
  LayoutGrid,
  Users,
  Building2,
  Clock,
  ClipboardCheck,
  CalendarDays,
  FileText,
  BarChart3,
  CreditCard,
  Settings as SettingsIcon,
  LogOut,
  Orbit,
  Menu,
  X,
  KeyRound,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { auth, db } from "@/lib/firebase";
import { isAppOnlyRole, useAuth } from "@/lib/AuthContext";
import { isProPlan } from "@/lib/stripe/tiers";
import { PastDueBanner } from "@/components/PastDueBanner";
import { BillingLockScreen } from "@/components/BillingLockScreen";
import { useBillingLock } from "@/lib/hooks/useBillingLock";
import { PermissionToastHost } from "@/components/PermissionToastHost";
import { TermsReacceptModal } from "@/components/dashboard/TermsReacceptModal";
import { TERMS_VERSION } from "@/components/legal/TermsContent";
import { useAdminAccess } from "@/lib/hooks/useAdminAccess";
import type { PermissionKey } from "@/lib/adminAccess";
import { useSeasonalTheme } from "@/lib/hooks/useSeasonalTheme";
import { SeasonalDecoration } from "@/components/seasonal/SeasonalDecoration";
import { SeasonalPreviewTag } from "@/components/seasonal/SeasonalPreviewTag";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Overview", icon: LayoutGrid },
  { href: "/dashboard/employees", label: "Employees", icon: Users },
  { href: "/dashboard/sites", label: "Jobs", icon: Building2 },
  { href: "/dashboard/time", label: "Time Tracking", icon: Clock },
  { href: "/dashboard/timesheet-approvals", label: "Approvals", icon: ClipboardCheck },
  // Scheduling V1: every admin/owner (read-only without Scheduling, decision
  // 2); hidden with the rest for "no access yet" admins.
  { href: "/dashboard/schedule", label: "Schedule", icon: CalendarDays },
  { href: "/dashboard/reports", label: "Reports", icon: FileText },
  { href: "/dashboard/analytics", label: "Analytics", icon: BarChart3, pro: true, perm: "analytics" as const },
  // Hotfix 12/03 (7B): Crew Access = temp links (Approve hours) or QR codes
  // (Create / edit employees); hidden + direct URL blocked with neither.
  { href: "/dashboard/crew-access", label: "Crew Access", icon: KeyRound, pro: true, anyPerm: ["approveHours", "employees"] as const },
  // Billing is filtered out below for non-owners - only the owner has
  // Stripe access.
  { href: "/dashboard/billing", label: "Billing", icon: CreditCard, perm: "billing" as const },
  { href: "/dashboard/settings", label: "Settings", icon: SettingsIcon, perm: "settings" as const },
];

type NavItem = (typeof NAV_ITEMS)[number];
// A menu item's permission gate: one permission (perm) or any of several (anyPerm).
function navAllowed(item: NavItem, can: (key: PermissionKey) => boolean): boolean {
  if ("perm" in item && item.perm && !can(item.perm)) return false;
  if ("anyPerm" in item && item.anyPerm && !item.anyPerm.some((k) => can(k))) return false;
  return true;
}

export default function DashboardLayout({ children }: { children: ReactNode }) {
  const { currentUser, userData, loading } = useAuth();
  // Task 4: nav + page guards follow the admin's permissions (UI only - the
  // rules and the server enforce them for real).
  const adminAccess = useAdminAccess();
  const router = useRouter();
  const pathname = usePathname();
  const [companyName, setCompanyName] = useState<string | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [subscriptionStatus, setSubscriptionStatus] = useState<string | null>(null);
  const [planTier, setPlanTier] = useState<string | null>(null);
  // Phase B: when Stripe marked the subscription unpaid (website lock).
  const [unpaidSinceMs, setUnpaidSinceMs] = useState<number | null>(null);
  const [companyTermsVersion, setCompanyTermsVersion] = useState<string | null | undefined>(undefined);
  // Holiday UI (docs/holiday-ui-plan.md): the company's toggle, from the
  // company listener below; the hook adds Remote Config + the date window.
  const [holidayUiEnabled, setHolidayUiEnabled] = useState(false);
  const { theme: seasonalTheme, preview: seasonalPreview } = useSeasonalTheme(holidayUiEnabled);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem("dashboardSidebarCollapsed") === "true";
  });

  useEffect(() => {
    window.localStorage.setItem("dashboardSidebarCollapsed", String(sidebarCollapsed));
  }, [sidebarCollapsed]);

  useEffect(() => {
    if (!loading && !currentUser) {
      router.push("/login");
      return;
    }
    if (!loading && userData?.role === "supervisor") {
      router.push("/mobile-only");
      return;
    }
    // Task 5 (K10): a kiosk login is app-only too, never the dashboard.
    if (!loading && isAppOnlyRole(userData?.role)) {
      router.push("/use-app");
      return;
    }
    // Billing: owner, Full access, or the Billing permission (D8).
    if (!loading && userData && !adminAccess.can("billing") && pathname.startsWith("/dashboard/billing")) {
      router.push("/403");
      return;
    }
    const blocked = NAV_ITEMS.find((item) => item.href !== "/dashboard" && pathname.startsWith(item.href) && !navAllowed(item, adminAccess.can));
    if (!loading && userData && blocked) router.push("/dashboard");
  }, [loading, currentUser, userData, pathname, router, adminAccess]);

  useEffect(() => {
    // Employee App logins can't read the company doc (firestore.rules) and
    // are being redirected to /use-app anyway.
    if (!userData?.companyId || isAppOnlyRole(userData.role)) return;
    const companyRef = doc(db, "companies", userData.companyId);
    const unsubscribe = onSnapshot(companyRef, (snapshot) => {
      const data = snapshot.exists() ? snapshot.data() : null;
      setCompanyName(data?.name ?? null);
      setLogoUrl(data?.logoUrl ?? null);
      setSubscriptionStatus(data?.subscriptionStatus ?? null);
      setPlanTier(data?.planTier ?? null);
      setUnpaidSinceMs(typeof data?.unpaidSince?.toMillis === "function" ? data.unpaidSince.toMillis() : null);
      setCompanyTermsVersion(data?.termsVersion ?? null);
      setHolidayUiEnabled(data?.holidayUiEnabled === true);
    });
    return unsubscribe;
  }, [userData?.companyId, userData?.role]);

  // Unpaid (docs/custom-card-plan.md, Phase B): the website is locked except
  // Billing. Billing users are sent there; everyone else gets the lock screen.
  const billingLock = useBillingLock({
    subscriptionStatus,
    unpaidSinceMs,
    canUseBilling: adminAccess.can("billing"),
    pathname,
  });
  useEffect(() => {
    if (!loading && userData && billingLock.sendToBilling) router.replace("/dashboard/billing");
  }, [loading, userData, billingLock.sendToBilling, router]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional: close the mobile sidebar after any route change.
    setSidebarOpen(false);
  }, [pathname]);

  if (loading) {
    return (
      <div className="flex min-h-full flex-1 items-center justify-center bg-gray-50">
        <p className="text-sm text-gray-600">Loading...</p>
      </div>
    );
  }

  if (!currentUser || userData?.role === "supervisor" || isAppOnlyRole(userData?.role)) {
    return null;
  }

  async function handleSignOut() {
    await signOut(auth);
    router.push("/login");
  }

  const isPro = isProPlan(planTier);

  return (
    <div className="flex min-h-full flex-1 bg-gray-50">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 -translate-x-full flex-col border-r border-gray-200 bg-white transition-[transform,width] duration-200 lg:static lg:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : ""
        } ${sidebarCollapsed ? "lg:w-[76px]" : "lg:w-60"}`}
      >
        <div
          className={`flex items-center gap-2 border-b border-gray-200 px-6 py-5 ${
            sidebarCollapsed ? "lg:justify-center lg:px-2" : "justify-between"
          }`}
        >
          <div className={`flex items-center gap-2 ${sidebarCollapsed ? "lg:hidden" : ""}`}>
            <span className="relative inline-flex shrink-0">
              <Orbit className="h-5 w-5 shrink-0 text-accent" />
              <SeasonalDecoration theme={seasonalTheme} slot="brand" />
            </span>
            <span className="text-base font-semibold text-gray-950">Orbitsworks</span>
            {isPro && (
              <span className="rounded-full bg-accent/10 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                PRO
              </span>
            )}
          </div>
          <div className={`hidden items-center gap-1 ${sidebarCollapsed ? "lg:flex" : ""}`}>
            <span className="relative inline-flex shrink-0">
              <Orbit className="h-5 w-5 shrink-0 text-accent" />
              <SeasonalDecoration theme={seasonalTheme} slot="brand" />
            </span>
            {isPro && (
              <span className="rounded-full bg-accent/10 px-1 py-0.5 text-[8px] font-semibold text-accent">
                PRO
              </span>
            )}
          </div>
          <button
            onClick={() => setSidebarOpen(false)}
            className="rounded-md p-1 text-gray-600 hover:bg-gray-50 lg:hidden"
            aria-label="Close menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className={`flex-1 space-y-1 py-5 ${sidebarCollapsed ? "lg:px-2" : "px-4"}`}>
          {NAV_ITEMS.filter((item) => !adminAccess.noAccess && navAllowed(item, adminAccess.can)).map((item) => {
            const isActive =
              item.href === "/dashboard"
                ? pathname === "/dashboard"
                : pathname === item.href || pathname.startsWith(item.href + "/");
            const Icon = item.icon;

            return (
              <Link
                key={item.href}
                href={item.href}
                title={sidebarCollapsed ? item.label : undefined}
                className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors ${
                  sidebarCollapsed ? "lg:justify-center" : ""
                } ${
                  isActive
                    ? "bg-accent/10 font-medium text-accent"
                    : "text-gray-600 hover:bg-gray-50 hover:text-gray-950"
                }`}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" />
                <span className={sidebarCollapsed ? "lg:hidden" : ""}>{item.label}</span>
                {item.pro && !isPro && (
                  <span
                    className={`ml-auto rounded-full bg-accent/10 px-1.5 py-0.5 text-[10px] font-semibold text-accent ${
                      sidebarCollapsed ? "lg:hidden" : ""
                    }`}
                  >
                    PRO
                  </span>
                )}
              </Link>
            );
          })}

          <button
            onClick={() => setSidebarCollapsed((prev) => !prev)}
            title={sidebarCollapsed ? "Expand menu" : "Collapse menu"}
            className={`hidden w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-gray-600 transition-colors hover:bg-gray-50 hover:text-gray-950 lg:flex ${
              sidebarCollapsed ? "lg:justify-center" : ""
            }`}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-[18px] w-[18px] shrink-0" />
            ) : (
              <>
                <PanelLeftClose className="h-[18px] w-[18px] shrink-0" />
                <span>Collapse</span>
              </>
            )}
          </button>
        </nav>

        <div className={`border-t border-gray-200 py-4 ${sidebarCollapsed ? "lg:px-2" : "px-4"}`}>
          <button
            onClick={handleSignOut}
            title={sidebarCollapsed ? "Logout" : undefined}
            className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm text-gray-600 transition-colors hover:bg-gray-50 hover:text-gray-950 ${
              sidebarCollapsed ? "lg:justify-center" : ""
            }`}
          >
            <LogOut className="h-[18px] w-[18px] shrink-0" />
            <span className={sidebarCollapsed ? "lg:hidden" : ""}>Logout</span>
          </button>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        {subscriptionStatus === "past_due" && <PastDueBanner />}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-gray-200 bg-white px-4 py-3 sm:px-6 lg:justify-end lg:px-8">
          <button
            onClick={() => setSidebarOpen(true)}
            className="rounded-md p-1.5 text-gray-600 hover:bg-gray-50 lg:hidden"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </button>

          {logoUrl && (
            <img
              src={logoUrl}
              alt="Company logo"
              className="h-9 w-9 rounded-full object-cover"
            />
          )}
        </div>
        <SeasonalDecoration theme={seasonalTheme} slot="belowTopBar" />

        <div className="w-full px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
          {adminAccess.noAccess ? (
            // Task 4 (D9): a new admin starts with no sites + no permissions.
            <div className="mx-auto mt-16 max-w-md rounded-xl border border-gray-200 bg-white p-8 text-center">
              <h1 className="text-base font-semibold text-gray-950">No access yet</h1>
              <p className="mt-2 text-sm text-gray-600">
                Your admin account is set up, but you don&apos;t have access to any job sites or actions yet. Ask the
                owner to set your permissions (Employees &gt; your name &gt; Permissions).
              </p>
            </div>
          ) : billingLock.showLockScreen ? (
            <BillingLockScreen freeOn={billingLock.freeOn} />
          ) : billingLock.sendToBilling ? null : (
            children
          )}
        </div>
        <PermissionToastHost />
        {/* Localhost only: dropped from production builds. */}
        {process.env.NODE_ENV === "development" && seasonalPreview && (
          <SeasonalPreviewTag preview={seasonalPreview} companyEnabled={holidayUiEnabled} />
        )}
      </main>

      {userData?.role === "owner" &&
        companyTermsVersion !== undefined &&
        companyTermsVersion !== TERMS_VERSION && (
          <TermsReacceptModal termsVersion={TERMS_VERSION} />
        )}
    </div>
  );
}
