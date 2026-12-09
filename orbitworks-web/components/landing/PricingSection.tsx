import { PublicPlans } from "@/components/dashboard/billing/PlansList";
import { PRO_FEATURES } from "@/components/dashboard/billing/planFeatures";

// Longer copy for each Pro feature, keyed by the card title in PRO_FEATURES
// so the icon and name always match the plan card above.
const PRO_DETAILS: Record<string, { what: string; example: string }> = {
  "Location tracking": {
    what: "Every clock-in and clock-out records where it happened, so you can see the location next to the punch when you review hours.",
    example:
      "An employee says they started at the Elm Street site at 7:00. You open the punch and see it was recorded there at 7:02 - no phone calls needed.",
  },
  Geofencing: {
    what: "Draw a radius around each job site. A clock-in outside that radius sends an alert to your admins and supervisors to review.",
    example:
      "Your Riverside site has a 150 m geofence. Someone clocks in from a gas station two miles away - you get an alert and decide whether it was fine.",
  },
  "Face verification": {
    what: "Each clock-in photo is compared against the employee's profile photo to confirm the right person is clocking in.",
    example:
      "One worker punches in for a friend who's running late. The photo doesn't match the profile, so the punch is flagged for you to review.",
  },
  "Device recognition": {
    what: "See which phone or tablet every punch came from, and give devices names so Time Tracking shows who used what.",
    example:
      "You name the site tablets \"Main St iPad\" and \"Warehouse iPad\". When a punch comes from an unknown phone, it stands out right away.",
  },
  "Job cost analytics": {
    what: "Analytics breaks down labor cost by job site, overtime, and in-house vs. subcontractor spend.",
    example:
      "Before quoting a new job, you check what the last three similar sites really cost in labor - including how much went to overtime.",
  },
  "Temp clock-in links": {
    what: "Create a short-lived link for one job site (10, 30 or 60 minutes). Anyone who opens it can clock in or out with their PIN and a photo - no app install.",
    example:
      "A day crew shows up and the site tablet is dead. You send a 30-minute link to the foreman, who passes the phone around so everyone clocks in.",
  },
  "Kiosk mode": {
    what: "Turn a tablet into a shared clock-in station that stays at the job site. Employees walk up, enter their PIN, and a photo is taken.",
    example:
      "Mount an iPad at the warehouse entrance. Thirty people clock in at shift change without anyone handing a phone around.",
  },
  "QR group sign-up": {
    what: "Create a crew code with a QR code. Employees scan it to create their own accounts and join the right job site.",
    example:
      "On the first day of a new project, you print the QR code on the site sign-in sheet. Twenty new hires scan it and are set up before lunch.",
  },
};

export default function PricingSection() {
  return (
    <section id="pricing" className="bg-gray-50">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-24">
        <div className="text-center">
          <h2 className="text-2xl font-semibold text-gray-950 sm:text-3xl">
            Simple pricing, based on your crew size.
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-sm text-gray-600">
            Pick how many employees you have to see the price. Start free and
            upgrade any time from Billing.
          </p>
        </div>

        <div className="mt-8">
          <PublicPlans />
        </div>

        {/* Pro in more depth */}
        <div className="mt-20">
          <h3 className="text-xl font-semibold text-gray-950 sm:text-2xl">
            What you get with Pro
          </h3>
          <p className="mt-2 max-w-2xl text-sm text-gray-600">
            Everything in Core, plus tools that protect your job sites. Here&apos;s
            what each one does and how crews use it day to day.
          </p>
          <div className="mt-8 grid gap-6 sm:grid-cols-2">
            {PRO_FEATURES.map(({ icon: Icon, title }) => {
              const detail = PRO_DETAILS[title];
              if (!detail) return null;
              return (
                <div key={title} className="rounded-xl border border-gray-200 bg-white p-6">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-accent/10">
                      <Icon className="h-5 w-5 text-accent" />
                    </span>
                    <h4 className="text-base font-semibold text-gray-950">{title}</h4>
                  </div>
                  <p className="mt-3 text-sm text-gray-600">{detail.what}</p>
                  <div className="mt-4 rounded-lg bg-gray-50 p-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-accent">
                      Example
                    </p>
                    <p className="mt-1 text-sm text-gray-600">{detail.example}</p>
                  </div>
                </div>
              );
            })}
          </div>
          <p className="mt-6 text-sm text-gray-500">
            Face verification and geofencing only create alerts for your
            admins and supervisors to review - a mismatch or an
            out-of-geofence clock-in is never blocked or auto-corrected.
          </p>
        </div>
      </div>
    </section>
  );
}
