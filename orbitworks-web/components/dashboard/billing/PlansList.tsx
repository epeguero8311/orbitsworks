"use client";

import { useState, type ComponentType } from "react";
import {
  Check,
  Link as LinkIcon,
  MapPin,
  PieChart,
  Radar,
  ScanFace,
  Smartphone,
} from "lucide-react";
import {
  getTierByKey,
  getTiersByProduct,
  PRO_PLAN_ENABLED,
  type PlanProduct,
  type PriceTier,
} from "@/lib/stripe/tiers";
import { CustomPlanNote } from "@/components/dashboard/billing/CurrentPlanCard";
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

const PRO_FEATURES: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  line: string;
}[] = [
  { icon: MapPin, title: "Location tracking", line: "See where each punch happens." },
  { icon: Radar, title: "Geofencing", line: "Boundaries around job sites." },
  { icon: ScanFace, title: "Face verification", line: "Catch buddy punching." },
  { icon: Smartphone, title: "Device recognition", line: "Know which device clocked in." },
  { icon: PieChart, title: "Job cost analytics", line: "Labor cost per job site." },
  { icon: LinkIcon, title: "Temp clock-in links", line: "Short-term access, no app." },
];

const PRO_ALSO_LINE = "+ Also: Kiosk mode and QR group sign-up";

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

function FitNote({ size, activeCount }: { size: SizeChoice; activeCount: number }) {
  const fits = size === "custom" || size >= activeCount;
  const noun = activeCount === 1 ? "employee" : "employees";
  return fits ? (
    <p className="mt-2 text-xs font-medium text-green-700">
      Fits your {activeCount} active {noun}
    </p>
  ) : (
    <p className="mt-2 text-xs font-medium text-amber-700">
      You have {activeCount} active {noun}, too many for this size
    </p>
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
  onTierClick: (tierKey: string) => void;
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
          <>
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
            <p className="mt-4 text-xs text-gray-500">{PRO_ALSO_LINE}</p>
          </>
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
        ) : tier ? (
          <button
            type="button"
            disabled={isCurrent || busy === tier.key}
            onClick={() => onTierClick(tier.key)}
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
// Custom-plan view: unchanged from before the tier picker (no picker, no
// buttons) - isCustomPlanCompany companies must not self-serve a change.
// ---------------------------------------------------------------------------

const PLAN_DESCRIPTIONS: Record<PlanProduct, string> = {
  core: "Clock-in/out, timesheets, and approvals.",
  pro: "Everything in Core, plus geolocation, geofencing, device recognition, face recognition, job site cost analytics, and temporary clock-in links.",
};

function PlanToggle({
  selected,
  onSelect,
}: {
  selected: PlanProduct;
  onSelect: (product: PlanProduct) => void;
}) {
  return (
    <div className="inline-flex rounded-lg bg-gray-100 p-1">
      {(["core", "pro"] as const).map((product) => {
        const isSelected = selected === product;
        return (
          <button
            key={product}
            type="button"
            onClick={() => onSelect(product)}
            className={`rounded-md px-4 py-1.5 text-sm font-medium capitalize transition-colors ${
              isSelected
                ? "bg-accent text-white"
                : "text-gray-600 hover:text-gray-950"
            }`}
          >
            {product}
          </button>
        );
      })}
    </div>
  );
}

function CustomPlansView({ currentPlanTier }: { currentPlanTier: string }) {
  const currentProduct = getTierByKey(currentPlanTier)?.product ?? "core";
  const [selected, setSelected] = useState<PlanProduct>(currentProduct);
  const tiers = getTiersByProduct(selected, currentPlanTier);

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-gray-950">Plans</h2>
          <p className="mt-1 text-xs text-gray-600">
            Pricing is based on your active employees (including
            supervisors) and your total employee records, active and
            inactive combined.
          </p>
        </div>

        {PRO_PLAN_ENABLED && (
          <PlanToggle selected={selected} onSelect={setSelected} />
        )}
      </div>

      <CustomPlanNote className="mt-4 rounded-lg bg-accent/10 px-3.5 py-2 text-xs font-medium text-gray-950" />

      <div className="mt-5">
        <p className="text-xs text-gray-600">{PLAN_DESCRIPTIONS[selected]}</p>

        <div className="mt-3 divide-y divide-gray-100">
          {tiers.map((tier) => {
            const isCurrent = currentPlanTier === tier.key;
            return (
              <div
                key={tier.key}
                className={`flex items-center justify-between rounded-lg py-3.5 px-3 ${
                  isCurrent ? "ring-2 ring-accent bg-accent/5" : ""
                }`}
              >
                <div className="flex items-center gap-2.5">
                  {isCurrent && (
                    <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full bg-accent" />
                  )}
                  <p className="text-sm font-medium text-gray-950">
                    {tier.label}
                    <span className="ml-2 font-normal text-gray-600">
                      {tier.priceLabel}
                    </span>
                  </p>
                </div>
              </div>
            );
          })}

          <div className="flex flex-wrap items-center justify-between gap-2 py-3.5 px-3">
            <p className="text-sm font-medium text-gray-950">100+ employees</p>
            <p className="text-sm text-gray-600">
              Contact us at{" "}
              <a
                href={`mailto:${CONTACT_EMAIL}`}
                className="font-medium text-accent hover:underline"
              >
                {CONTACT_EMAIL}
              </a>{" "}
              for custom pricing
            </p>
          </div>
        </div>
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
  onTierClick: (tierKey: string) => void;
}) {
  const sizes = offeredSizes();
  const [size, setSize] = useState<SizeChoice>(() =>
    defaultSize(sizes, currentPlanTier, activeEmployeeCount)
  );
  const products: PlanProduct[] = PRO_PLAN_ENABLED ? ["core", "pro"] : ["core"];

  return (
    <div>
      <div className="flex flex-col items-center text-center">
        <h2 className="text-base font-semibold text-gray-950">Plans</h2>
        <p className="mt-1 max-w-xl text-xs text-gray-600">
          Pricing is based on your active employees (including supervisors)
          and your total employee records, active and inactive combined.
        </p>
        <div className="mt-4">
          <SizePicker sizes={sizes} selected={size} onSelect={setSize} />
        </div>
        <FitNote size={size} activeCount={activeEmployeeCount} />
      </div>

      <div
        className={`mt-6 grid grid-cols-1 gap-6 ${
          products.length > 1 ? "md:grid-cols-2" : "mx-auto max-w-md"
        }`}
      >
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
  isCustomPlan = false,
  busy,
  onTierClick,
}: {
  currentPlanTier: string;
  activeEmployeeCount: number;
  isCustomPlan?: boolean;
  busy: string | null;
  onTierClick: (tierKey: string) => void;
}) {
  if (isCustomPlan) return <CustomPlansView currentPlanTier={currentPlanTier} />;
  return (
    <TierPickerView
      currentPlanTier={currentPlanTier}
      activeEmployeeCount={activeEmployeeCount}
      busy={busy}
      onTierClick={onTierClick}
    />
  );
}
