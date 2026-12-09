"use client";

import { useState, type ComponentType } from "react";
import { Smartphone, Tablet, Users } from "lucide-react";

// One real-day walkthrough per way of clocking in. Copy checked against the
// app (12/09): supervisor app = PIN + photo on the supervisor's device,
// staggered breaks; Employee app = own phone, PIN + photo, own breaks and
// shift notes, My Hours; Kiosk = shared iPad, PIN -> Clock in/out or Break
// -> photo, back to the PIN pad after a few idle seconds, new staff can
// create an account if the admin turns it on. All three save punches
// offline and sync later.

interface Step {
  time: string;
  title: string;
  description: string;
}

interface Mode {
  key: string;
  icon: ComponentType<{ className?: string }>;
  label: string;
  badge?: string;
  heading: string;
  intro: string;
  steps: Step[];
}

const MODES: Mode[] = [
  {
    key: "supervisor",
    icon: Users,
    label: "Supervisor app",
    heading: "A real morning on the job site",
    intro:
      "A supervisor runs the whole crew from one phone or tablet. Here's a shift for a construction crew of 8, from clock-in to clock-out - staggered breaks and all.",
    steps: [
      {
        time: "7:00 AM",
        title: "Supervisor arrives and clocks in the crew",
        description:
          "The supervisor opens the tablet on-site and pulls up today's crew of 8. Each person enters their PIN one by one to clock in, with a photo captured as proof for each - no signal required.",
      },
      {
        time: "10:00 AM",
        title: "First half of the crew starts break",
        description:
          "4 of the 8 employees head to break. The supervisor starts a break for each of them on the tablet, while the other 4 keep working.",
      },
      {
        time: "10:30 AM",
        title: "Second half starts break, first half ends theirs",
        description:
          "30 minutes later, the first group is back to work - the supervisor ends their break. At the same time, the remaining 4 employees head out, and the supervisor starts their break.",
      },
      {
        time: "11:00 AM",
        title: "Second half ends their break",
        description:
          "The second group returns and the supervisor ends their break too. The whole crew is back on the clock, working.",
      },
      {
        time: "3:30 PM",
        title: "End of shift - clock everyone out",
        description:
          "The supervisor clocks out all 8 employees at the end of the day, each with a final photo as proof.",
      },
      {
        time: "No Wi-Fi, no problem",
        title: "Every event was already saved",
        description:
          "The job site never had a signal all day. It didn't matter - every clock-in, break, and clock-out was saved on the tablet the moment it happened, and synced automatically once the device found a connection back at the office.",
      },
    ],
  },
  {
    key: "employee",
    icon: Smartphone,
    label: "Employee app",
    heading: "A day for a hotel cleaning team",
    intro:
      "Each housekeeper clocks in on their own phone - no supervisor or shared device needed. Here's a day for a cleaning company working across two hotels.",
    steps: [
      {
        time: "8:00 AM",
        title: "Housekeepers clock in when they arrive",
        description:
          "Maria gets to the Bayview Hotel, opens the Orbitsworks app on her phone, enters her PIN, and a photo is taken as proof. Her teammates do the same as they arrive - no one waits in line.",
      },
      {
        time: "9:30 AM",
        title: "A second team starts at another hotel",
        description:
          "Across town, the Harbor Inn team clocks in on their own phones too. The manager sees both hotels on the live dashboard without driving between them.",
      },
      {
        time: "12:00 PM",
        title: "Everyone takes their own lunch",
        description:
          "Each housekeeper starts and ends their break from the app when it suits the floor they're on. Breaks are tracked per person, so no one has to remember to log them later.",
      },
      {
        time: "2:15 PM",
        title: "A note on the shift",
        description:
          "Maria adds a note to her shift: \"Two late checkouts on floor 4, stayed to finish.\" The manager sees it next to her hours when reviewing the day.",
      },
      {
        time: "4:30 PM",
        title: "Clock out and check the week",
        description:
          "Maria clocks out with a final photo, then checks My Hours in the app to see the days she's worked this week.",
      },
      {
        time: "Spotty hotel Wi-Fi",
        title: "Punches still count",
        description:
          "The basement laundry room has no signal. Clock-ins made there are saved on the phone and sent automatically as soon as it reconnects - nothing is lost.",
      },
    ],
  },
  {
    key: "kiosk",
    icon: Tablet,
    label: "Kiosk",
    badge: "Pro",
    heading: "A day at a busy restaurant",
    intro:
      "One iPad stays by the back door as a shared clock-in station. Staff walk up, enter their PIN, and get back to work. Here's a day with a lunch and a dinner crew.",
    steps: [
      {
        time: "9:00 AM",
        title: "Prep cooks clock in at the kiosk",
        description:
          "The kitchen team walks in the back door and taps their PIN on the iPad. They pick Clock in, a photo is taken, and the screen goes straight back to the PIN pad for the next person.",
      },
      {
        time: "11:00 AM",
        title: "Lunch servers arrive",
        description:
          "Servers clock in the same way, one after another, in a few seconds each. No manager has to stop what they're doing to clock anyone in.",
      },
      {
        time: "2:30 PM",
        title: "Breaks between rushes",
        description:
          "After the lunch rush, staff enter their PIN, tap Break, and start their break. When they're back, they end it the same way.",
      },
      {
        time: "4:00 PM",
        title: "A new hire signs up on the spot",
        description:
          "A new dishwasher starts today. If you've turned it on, they create their own account right on the kiosk and are ready to clock in - no paperwork run to the office.",
      },
      {
        time: "4:30 PM",
        title: "Shift change",
        description:
          "The lunch crew clocks out while the dinner crew clocks in at the same iPad. The manager sees exactly who's on the floor on the live dashboard.",
      },
      {
        time: "Internet down?",
        title: "The kiosk keeps working",
        description:
          "If the restaurant's internet drops during dinner service, the kiosk keeps taking punches, saves them on the iPad, and sends them once it's back online.",
      },
    ],
  },
];

export default function ModeScenarios() {
  const [active, setActive] = useState(MODES[0].key);
  const mode = MODES.find((m) => m.key === active) ?? MODES[0];

  return (
    <div className="mt-16 rounded-2xl border border-gray-200 bg-white p-8 sm:p-10">
      <h3 className="text-xl font-semibold text-gray-950">
        Three ways to clock in
      </h3>
      <p className="mt-2 text-sm text-gray-600">
        Pick the setup that fits your team - see a real day with each one.
      </p>

      <div
        role="tablist"
        aria-label="Ways to clock in"
        className="mt-6 inline-flex flex-wrap gap-1 rounded-lg bg-gray-100 p-1"
      >
        {MODES.map((m) => {
          const Icon = m.icon;
          const selected = m.key === active;
          return (
            <button
              key={m.key}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`mode-panel-${m.key}`}
              onClick={() => setActive(m.key)}
              className={`flex items-center gap-2 rounded-md px-3.5 py-2 text-sm font-medium transition-colors ${
                selected ? "bg-white text-gray-950 shadow-sm" : "text-gray-600 hover:text-gray-950"
              }`}
            >
              <Icon className="h-4 w-4" />
              {m.label}
              {m.badge && (
                <span className="rounded-full bg-accent/10 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                  {m.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div id={`mode-panel-${mode.key}`} role="tabpanel" className="mt-8">
        <h4 className="text-lg font-semibold text-gray-950">{mode.heading}</h4>
        <p className="mt-1.5 text-sm text-gray-600">{mode.intro}</p>
        <ol className="mt-8 space-y-6">
          {mode.steps.map((step, index) => (
            <li key={step.title} className="flex gap-4">
              <div className="flex flex-shrink-0 flex-col items-center">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-xs font-semibold text-white">
                  {index + 1}
                </div>
                {index < mode.steps.length - 1 && (
                  <div className="mt-1 w-px flex-1 bg-gray-200" />
                )}
              </div>
              <div className="pb-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-accent">
                  {step.time}
                </span>
                <p className="mt-1 text-base font-semibold text-gray-950">
                  {step.title}
                </p>
                <p className="mt-1 text-sm leading-relaxed text-gray-600">
                  {step.description}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
