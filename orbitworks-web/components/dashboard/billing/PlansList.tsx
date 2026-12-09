"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Minus } from "lucide-react";
import { PRO_FEATURES } from "@/components/dashboard/billing/planFeatures";
import {
  PRO_PLAN_ENABLED,
  type PlanProduct,
  type PriceTier,
} from "@/lib/stripe/tiers";
import {
  capsLine,
  ctaLabel,
  defaultSize,
  offeredSizes,
  splitPrice,
  tierForCard,
  type SizeChoice,
} from "@/lib/stripe/tierPicker";

const CONTACT_EMAIL = "info@orbitsworks.com";

// ---------------------------------------------------------------------------
// Plan card content. One const per plan; checked against the code on
// 12/08: every Core item below has no Pro gate (isProPlan) anywhere in the
// web, functions or app code, and email invites are isCoreOrProPlan.
// ---------------------------------------------------------------------------

const CORE_FEATURES: string[] = [
  "Mobile clock-in with PIN + photo",
  "Scheduling",
  "Approve hours + alerts",
  "Overtime, breaks and tips",
  "Payroll-ready exports",
  "Employee app (email invites)",
];


// Free plan card, public landing page only (Billing already shows the
// free state). Checked 12/09: FREE_EMPLOYEE_CAP = 8 active (supervisors
// count, no total cap); the only paid gate below Pro is Employee App email
// invites (isCoreOrProPlan).
const FREE_PLAN_CAP = 8;

const FREE_FEATURES: string[] = [
  "Supervisor app clock-in with PIN + photo",
  "Scheduling",
  "Approve hours + alerts",
  "Overtime, breaks and tips",
  "Payroll-ready exports",
];

const FREE_NOT_INCLUDED: string[] = ["Employee app (own-phone clock-in)", "Pro features"];

function FreeCard() {
  return (
    <div className="flex h-full flex-col rounded-xl border border-gray-200 bg-white p-6">
      <div className="flex h-5 items-center">
        <p className="text-[11px] font-semibold tracking-wider text-accent">ORBITSWORKS FREE</p>
      </div>
      <h3 className="mt-2 text-lg font-semibold text-gray-950">Start with a small crew</h3>
      <p className="mt-1 text-sm text-gray-600">Free for small teams - no card needed.</p>

      <div className="mt-5">
        <p className="text-3xl font-semibold text-gray-950">
          $0
          <span className="ml-0.5 text-sm font-normal text-gray-600">/mo</span>
        </p>
        <p className="mt-1 text-xs text-gray-600">
          Up to {FREE_PLAN_CAP} active employees, supervisors included
        </p>
      </div>

      <hr className="my-5 border-gray-200" />

      <div className="flex-1">
        <ul className="space-y-2.5">
          <li className="flex items-start gap-2.5 text-sm text-gray-950">
            <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-accent" />
            {FREE_PLAN_CAP} employee accounts
          </li>
          {FREE_FEATURES.map((f) => (
            <li key={f} className="flex items-start gap-2.5 text-sm text-gray-950">
              <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-accent" />
              {f}
            </li>
          ))}
          {FREE_NOT_INCLUDED.map((f) => (
            <li key={f} className="flex items-start gap-2.5 text-sm text-gray-400">
              <Minus className="mt-0.5 h-4 w-4 flex-shrink-0" />
              {f}
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-6">
        <Link
          href="/signup"
          className="block w-full rounded-lg border border-gray-200 px-4 py-2.5 text-center text-sm font-medium text-gray-950 transition-colors hover:border-gray-300"
        >
          Get started free
        </Link>
      </div>
    </div>
  );
}

const PLAN_COPY: Record<PlanProduct, { eyebrow: string; headline: string; subtitle: string }> = {
  core: {
    eyebrow: "ORBITSWORKS CORE",
    headline: "Everything to track time",
    subtitle: "Clock-ins, schedules and payroll-ready hours.",
  },
  pro: {
    eyebrow: "ORBITSWORKS PRO",
    headline: "More control. More visibility.",
    subtitle: "Everything in Core, plus tools to protect job sites.",
  },
};

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function SizePicker({
  sizes,
  selected,
  onSelect,
}: {
  sizes: number[];
  selected: SizeChoice;
  onSelect: (s: SizeChoice) => void;
}) {
  const options: { value: SizeChoice; label: string }[] = [
    ...sizes.map((s, i) => ({ value: s as SizeChoice, label: i === 0 ? `Up to ${s}` : String(s) })),
    { value: "custom", label: `${sizes[sizes.length - 1] ?? 0}+` },
  ];
  return (
    <div
      role="radiogroup"
      aria-label="Number of employees"
      className="inline-flex flex-wrap rounded-lg bg-gray-100 p-1"
    >
      {options.map((o) => {
        const isSelected = selected === o.value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={isSelected}
            onClick={() => onSelect(o.value)}
            className={`rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors ${
              isSelected ? "bg-white text-gray-950 shadow-sm" : "text-gray-600 hover:text-gray-950"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function PlanCard({
  product,
  tier,
  size,
  maxSize,
  currentPlanTier,
  busy,
  onTierClick,
}: {
  product: PlanProduct;
  tier: PriceTier | null;
  size: SizeChoice;
  maxSize: number;
  currentPlanTier: string;
  busy: string | null;
  // Absent = public pricing on the landing page: the button goes to signup.
  onTierClick?: (tierKey: string) => void;
}) {
  const copy = PLAN_COPY[product];
  const isPro = product === "pro";
  const isContact = size === "custom";
  const isCurrent = !!tier && tier.key === currentPlanTier;

  return (
    <div
      className={`flex h-full flex-col rounded-xl bg-white p-6 ${
        isPro ? "border-2 border-accent" : "border border-gray-200"
      }`}
    >
      <div className="flex h-5 items-center justify-between gap-2">
        <p className="text-[11px] font-semibold tracking-wider text-accent">{copy.eyebrow}</p>
        {isPro && (
          <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent">
            Advanced
          </span>
        )}
      </div>
      <h3 className="mt-2 text-lg font-semibold text-gray-950">{copy.headline}</h3>
      <p className="mt-1 text-sm text-gray-600">{copy.subtitle}</p>

      <div className="mt-5">
        {isContact ? (
          <p className="text-3xl font-semibold text-gray-950">Custom</p>
        ) : tier ? (
          <p className="text-3xl font-semibold text-gray-950">
            {splitPrice(tier.priceLabel)}
            <span className="ml-0.5 text-sm font-normal text-gray-600">/mo</span>
          </p>
        ) : (
          <p className="text-3xl font-semibold text-gray-400">-</p>
        )}
        <p className="mt-1 text-xs text-gray-600">
          {isContact
            ? `More than ${maxSize} active employees`
            : tier
            ? capsLine(tier)
            : "Not available for this size"}
        </p>
      </div>

      <hr className="my-5 border-gray-200" />

      <div className="flex-1">
        {isPro ? (
            <ul
              className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${
                onTierClick ? "" : "lg:grid-cols-1"
              }`}
            >
              {PRO_FEATURES.map(({ icon: Icon, title, line }) => (
                <li key={title} className="flex items-start gap-2.5">
                  <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-accent/10">
                    <Icon className="h-4 w-4 text-accent" />
                  </span>
                  <span>
                    <span className="block text-sm font-medium text-gray-950">{title}</span>
                    <span className="block text-xs text-gray-600">{line}</span>
                  </span>
                </li>
              ))}
            </ul>
        ) : (
          <ul className="space-y-2.5">
            {CORE_FEATURES.map((f) => (
              <li key={f} className="flex items-start gap-2.5 text-sm text-gray-950">
                <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-accent" />
                {f}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-6">
        {isContact ? (
          <>
            <a
              href={`mailto:${CONTACT_EMAIL}`}
              className={`block w-full rounded-lg px-4 py-2.5 text-center text-sm font-medium transition-colors ${
                isPro
                  ? "bg-accent text-white hover:bg-accent-hover"
                  : "border border-accent text-accent hover:bg-accent/10"
              }`}
            >
              Contact us
            </a>
            <p className="mt-2 text-center text-xs text-gray-600">
              Email us at{" "}
              <a
                href={`mailto:${CONTACT_EMAIL}`}
                className="select-all font-medium text-accent hover:underline"
              >
                {CONTACT_EMAIL}
              </a>
            </p>
          </>
        ) : tier && !onTierClick ? (
          <Link
            href="/signup"
            className={`block w-full rounded-lg px-4 py-2.5 text-center text-sm font-medium transition-colors ${
              isPro
                ? "bg-accent text-white hover:bg-accent-hover"
                : "border border-accent text-accent hover:bg-accent/10"
            }`}
          >
            Get started
          </Link>
        ) : tier ? (
          <button
            type="button"
            disabled={isCurrent || busy === tier.key}
            onClick={() => onTierClick?.(tier.key)}
            className={`w-full rounded-lg px-4 py-2.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
              isCurrent
                ? "border border-gray-200 text-gray-600"
                : isPro
                ? "bg-accent text-white hover:bg-accent-hover"
                : "border border-accent text-accent hover:bg-accent/10"
            }`}
          >
            {isCurrent
              ? "Current plan"
              : busy === tier.key
              ? "Loading..."
              : ctaLabel(tier, currentPlanTier)}
          </button>
        ) : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function TierPickerView({
  currentPlanTier,
  activeEmployeeCount,
  busy,
  onTierClick,
}: {
  currentPlanTier: string;
  activeEmployeeCount: number;
  busy: string | null;
  onTierClick?: (tierKey: string) => void;
}) {
  const sizes = offeredSizes();
  const [size, setSize] = useState<SizeChoice>(() =>
    defaultSize(sizes, currentPlanTier, activeEmployeeCount)
  );
  const products: PlanProduct[] = PRO_PLAN_ENABLED ? ["core", "pro"] : ["core"];

  return (
    <div>
      <div className="flex flex-col items-center text-center">
        {onTierClick && <h2 className="text-base font-semibold text-gray-950">Plans</h2>}
        <p className="mt-1 max-w-xl text-xs text-gray-600">
          Pricing is based on your active employees (including supervisors)
          and your total employee records, active and inactive combined.
        </p>
        <div className="mt-4">
          <SizePicker sizes={sizes} selected={size} onSelect={setSize} />
        </div>
      </div>

      <div
        className={`mt-6 grid grid-cols-1 gap-6 ${
          !onTierClick
            ? products.length > 1
              ? "lg:grid-cols-3"
              : "md:grid-cols-2"
            : products.length > 1
            ? "md:grid-cols-2"
            : "mx-auto max-w-md"
        }`}
      >
        {!onTierClick && <FreeCard />}
        {products.map((product) => (
          <PlanCard
            key={product}
            product={product}
            tier={size === "custom" ? null : tierForCard(product, size, currentPlanTier)}
            size={size}
            maxSize={sizes[sizes.length - 1] ?? 0}
            currentPlanTier={currentPlanTier}
            busy={busy}
            onTierClick={onTierClick}
          />
        ))}
      </div>
    </div>
  );
}

export function PlansList({
  currentPlanTier,
  activeEmployeeCount,
  busy,
  onTierClick,
}: {
  currentPlanTier: string;
  activeEmployeeCount: number;
  busy: string | null;
  onTierClick: (tierKey: string) => void;
}) {
  return (
    <TierPickerView
      currentPlanTier={currentPlanTier}
      activeEmployeeCount={activeEmployeeCount}
      busy={busy}
      onTierClick={onTierClick}
    />
  );
}

// Same cards and size picker as Billing, for the public landing page:
// no company, no current plan, every button goes to /signup.
export function PublicPlans() {
  return <TierPickerView currentPlanTier="" activeEmployeeCount={0} busy={null} />;
}
