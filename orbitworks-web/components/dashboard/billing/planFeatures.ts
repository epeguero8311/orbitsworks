import type { ComponentType } from "react";
import {
  Link as LinkIcon,
  MapPin,
  PieChart,
  Radar,
  ScanFace,
  QrCode,
  Smartphone,
  Tablet,
} from "lucide-react";

// Pro plan card items. Plain module (no "use client") so both the Billing
// plan cards and the public landing page (server component) can read it.
export const PRO_FEATURES: {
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
  { icon: Tablet, title: "Kiosk mode", line: "Shared tablet for clock-ins on site." },
  { icon: QrCode, title: "QR group sign-up", line: "Employees join with one scan." },
];
