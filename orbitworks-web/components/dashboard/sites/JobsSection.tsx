"use client";

import { useState, FormEvent } from "react";
import { useJobs } from "@/lib/hooks/useJobs";
import { useShowMore } from "@/lib/hooks/useShowMore";
import { TITLES_PAGE_SIZE } from "@/lib/listPaging";
import { ShowMoreButton } from "@/components/dashboard/ShowMoreButton";
import { EditJobModal } from "@/components/dashboard/sites/EditJobModal";
import { isBelowOvertimeFloor, overtimeRateFloor, parseOvertimeRateInput } from "@/lib/jobOvertimeRate";
import { toastIfPermissionDenied } from "@/lib/permissionErrors";
import { useAdminAccess } from "@/lib/hooks/useAdminAccess";

export default function JobsSection() {
  // Hotfix 12/03 (7B): titles & pay = Edit pay rates & wages (D11).
  const canEditPay = useAdminAccess().can("editPay");
  const {
    jobs,
    loading: jobsLoading,
    addJob,
    updateJob,
    toggleJobActive,
    deleteJob,
  } = useJobs();

  const sortedJobs = [...jobs].sort(
    (a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0)
  );

  const [jobName, setJobName] = useState("");
  const [jobRate, setJobRate] = useState("");
  // Overtime (Task 1): optional fixed OT $/hr. Blank = rate x multiplier.
  const [jobOtRate, setJobOtRate] = useState("");
  const [isSubmittingJob, setIsSubmittingJob] = useState(false);
  const [jobError, setJobError] = useState("");

  // Phase 10 (W5): 10 at a time; Edit opens EditJobModal (by id, so the
  // window always shows the live title).
  const jobsPage = useShowMore(sortedJobs, TITLES_PAGE_SIZE);
  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const jobForModal = editingJobId ? jobs.find((j) => j.id === editingJobId) ?? null : null;

  // Warn only (never blocks): a fixed OT rate below 1.5x the hourly rate.
  const addFormRate = parseFloat(jobRate.trim());
  const addFormOtRate = parseOvertimeRateInput(jobOtRate);
  const addFormOtWarning =
    !isNaN(addFormRate) && addFormOtRate != null && isBelowOvertimeFloor(addFormRate, addFormOtRate)
      ? `Overtime rate is below 1.5x the hourly rate ($${overtimeRateFloor(addFormRate).toFixed(2)}). It will still save.`
      : "";

  async function handleAddJob(e: FormEvent) {
    e.preventDefault();
    setJobError("");
    setIsSubmittingJob(true);

    try {
      const rate = parseFloat(jobRate.trim());
      if (!jobName.trim() || isNaN(rate)) {
        setJobError("Enter a title and a valid hourly rate.");
        setIsSubmittingJob(false);
        return;
      }
      const otRate = parseOvertimeRateInput(jobOtRate);
      if (otRate === undefined) {
        setJobError("Enter a valid overtime rate, or leave it blank.");
        setIsSubmittingJob(false);
        return;
      }
      await addJob(jobName, rate, otRate);
      setJobName("");
      setJobRate("");
      setJobOtRate("");
    } catch (err) {
      console.error("Add job title error:", err);
      if (toastIfPermissionDenied(err, { action: "add job titles and pay rates", permission: "editPay" })) return;
      setJobError("Couldn't add the title. Try again.");
    } finally {
      setIsSubmittingJob(false);
    }
  }

  return (
    <section className="mt-10">
      <h2 className="text-base font-semibold text-gray-950">Titles & Pay</h2>
      <p className="mt-1 text-sm text-gray-600">
        Create titles with an hourly rate. Assign employees to a title
        instead of typing a rate by hand - editing a title&apos;s rate here
        updates pay for everyone currently assigned to it.
      </p>

      {canEditPay && (
      <form
        onSubmit={handleAddJob}
        className="mt-4 flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4 sm:flex-row sm:items-end"
      >
        <div className="flex-1">
          <label htmlFor="jobName" className="mb-1.5 block text-sm font-medium text-gray-950">
            Title name
          </label>
          <input
            id="jobName"
            type="text"
            required
            value={jobName}
            onChange={(e) => setJobName(e.target.value)}
            className="w-full rounded-md border border-gray-200 px-3 py-2 text-sm text-gray-950 outline-none focus:border-accent focus:ring-1 focus:ring-accent"
            placeholder="Painter"
          />
        </div>
        <div className="flex-1">
          <label htmlFor="jobRate" className="mb-1.5 block text-sm font-medium text-gray-950">
            Hourly rate
          </label>
          <input
            id="jobRate"
            type="number"
            step="0.01"
            min="0"
            required
            value={jobRate}
            onChange={(e) => setJobRate(e.target.value)}
            className="w-full rounded-md border border-gray-200 px-3 py-2 text-sm text-gray-950 outline-none focus:border-accent focus:ring-1 focus:ring-accent"
            placeholder="25.00"
          />
        </div>
        <div className="flex-1">
          <label htmlFor="jobOtRate" className="mb-1.5 block text-sm font-medium text-gray-950">
            Overtime rate <span className="font-normal text-gray-600">(optional)</span>
          </label>
          <input
            id="jobOtRate"
            type="number"
            step="0.01"
            min="0"
            value={jobOtRate}
            onChange={(e) => setJobOtRate(e.target.value)}
            className="w-full rounded-md border border-gray-200 px-3 py-2 text-sm text-gray-950 outline-none focus:border-accent focus:ring-1 focus:ring-accent"
            placeholder="Rate x multiplier"
          />
        </div>
        <button
          type="submit"
          disabled={isSubmittingJob}
          className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-60"
        >
          {isSubmittingJob ? "Adding..." : "Add title"}
        </button>
      </form>
      )}
      {addFormOtWarning && <p className="mt-2 text-sm text-amber-700">{addFormOtWarning}</p>}
      {jobError && <p className="mt-2 text-sm text-red-600">{jobError}</p>}

      <div className="mt-4 overflow-hidden rounded-lg border border-gray-200 bg-white">
        {jobsLoading ? (
          <p className="p-4 text-sm text-gray-600">Loading...</p>
        ) : jobs.length === 0 ? (
          <p className="p-4 text-sm text-gray-600">
            No titles yet. Add one above to get started.
          </p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-gray-200 text-gray-600">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Hourly rate</th>
                <th className="px-4 py-2 font-medium">Overtime rate</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium"></th>
              </tr>
            </thead>
            <tbody>
              {jobsPage.visible.map((job) => (
                <tr key={job.id} className="border-b border-gray-200 last:border-0">
                  <td className="px-4 py-2.5 text-gray-950">{job.name}</td>
                  <td className="px-4 py-2.5 text-gray-600">${job.hourlyRate.toFixed(2)}/hr</td>
                  <td className="px-4 py-2.5 text-gray-600">
                    {job.overtimeRate != null ? (
                      <>
                        ${job.overtimeRate.toFixed(2)}/hr
                        {isBelowOvertimeFloor(job.hourlyRate, job.overtimeRate) && (
                          <span className="ml-2 text-xs text-amber-700">Below 1.5x</span>
                        )}
                      </>
                    ) : (
                      <span className="text-gray-400">Multiplier</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                        job.active ? "bg-green-50 text-green-700" : "bg-gray-100 text-gray-600"
                      }`}
                    >
                      {job.active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {canEditPay && (
                      <button onClick={() => setEditingJobId(job.id)} className="text-sm font-medium text-accent hover:underline">
                        Edit
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <ShowMoreButton shown={jobsPage.shown} total={jobsPage.total} nextStep={jobsPage.nextStep} onShowMore={jobsPage.showMore} />
      </div>

      {jobForModal && (
        <EditJobModal
          key={jobForModal.id}
          job={jobForModal}
          updateJob={updateJob}
          toggleJobActive={toggleJobActive}
          deleteJob={deleteJob}
          onClose={() => setEditingJobId(null)}
        />
      )}
    </section>
  );
}
