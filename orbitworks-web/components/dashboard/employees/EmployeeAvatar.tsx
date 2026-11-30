"use client";

import { useState } from "react";

// Falls back to an initial instead of the browser's broken-image icon
// when photoUrl points at a Storage object that is missing, empty, or
// otherwise fails to load (e.g. a corrupt upload from a buggy mobile
// client - see lib/employeeQueueSync.js in orbitworks-app).
// Used by the Employees table and the Schedule week view.
export function EmployeeAvatar({ photoUrl, name }: { photoUrl?: string; name: string }) {
  const [failed, setFailed] = useState(false);

  if (!photoUrl || failed) {
    return (
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs font-medium text-gray-600">
        {name.charAt(0).toUpperCase()}
      </span>
    );
  }

  return (
    <img
      src={photoUrl}
      alt={name}
      className="h-7 w-7 shrink-0 rounded-full object-cover"
      onError={() => setFailed(true)}
    />
  );
}
