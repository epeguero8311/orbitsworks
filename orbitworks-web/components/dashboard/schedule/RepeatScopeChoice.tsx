"use client";

// Scheduling V1: edit/delete of a repeated shift asks which shifts it applies
// to. "This and following" can't move the date (Step 2 answer 6).
export function RepeatScopeChoice({
  action,
  dateChanged,
  busy,
  onJustThis,
  onFollowing,
  onCancel,
}: {
  action: "save" | "delete";
  dateChanged: boolean;
  busy: boolean;
  onJustThis: () => void;
  onFollowing: () => void;
  onCancel: () => void;
}) {
  const danger = action === "delete";
  const box = danger ? "border-red-200 bg-red-50" : "border-amber-200 bg-amber-50";
  const text = danger ? "text-red-700" : "text-amber-700";
  const choice = "rounded-md border border-gray-200 bg-white px-3 py-1 text-xs font-medium text-gray-950 hover:border-gray-300 disabled:opacity-60";
  return (
    <div className={`rounded-lg border p-3 ${box}`}>
      <p className={`text-xs ${text}`}>
        This is a repeated shift. {danger ? "Delete" : "Save changes to"} which shifts?
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" onClick={onJustThis} disabled={busy} className={choice}>
          Just this shift
        </button>
        <button type="button" onClick={onFollowing} disabled={busy || dateChanged} className={choice}>
          This and following
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className="text-xs font-medium text-gray-600 hover:text-gray-950">
          Cancel
        </button>
      </div>
      {dateChanged && <p className={`mt-1 text-xs ${text}`}>You changed the date, so only this shift can be saved.</p>}
    </div>
  );
}
