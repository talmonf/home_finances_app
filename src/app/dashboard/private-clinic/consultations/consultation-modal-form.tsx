import { ConfirmDeleteForm } from "@/components/confirm-delete";
import { GlobalFormSubmitFeedback } from "@/components/global-form-submit-feedback";
import { PendingSubmitButtonWithSpinner } from "@/components/pending-submit-button-with-spinner";
import { ConsultationOccurredAtField, ConsultationOccurredOnProvider } from "./consultation-occurred-on";
import { TherapyTransactionLinkSelect, type TherapyTransactionOption } from "@/components/therapy-transaction-link-select";
import {
  ConsultationAmountFields,
  ConsultationModalJobProgramFields,
  ConsultationScheduleDurationField,
  ConsultationTypeSelect,
} from "./consultation-modal-job-program-fields";
import type { ConsultationTypeDefaultRow } from "@/lib/therapy/consultation-type-defaults";
import { ConsultationModalParticipantsPicker } from "./consultation-modal-participants-client";
import { ConsultationReportActions } from "./consultation-report-actions";
import { ConsultationModalCancelLink, ConsultationModalShell } from "./consultation-modal-shell";

type JobOption = { id: string; label: string };
type ProgramOption = { id: string; jobId: string; label: string };
type TypeOption = { id: string; name: string; name_he: string | null };

type InitialConsultation = {
  id: string;
  job_id: string;
  program_id: string;
  consultation_type_id: string;
  occurred_at: string;
  amount: string;
  currency: string;
  linked_transaction_id: string;
  participant_ids: string[];
  notes: string;
};

type ScheduleDuration = {
  initialMinutes: number;
  fallbackMinutes: number;
  label: string;
  jobMinutes: Record<string, number>;
  programMinutes: Record<string, number>;
};

type Labels = {
  title: string;
  cancel: string;
  save: string;
  saving: string;
  deleting: string;
  delete: string;
  job: string;
  program: string;
  select: string;
  type: string;
  dateTime: string;
  amountLabel: string;
  linkedTx: string;
  clients: string;
  selectClientPlaceholder: string;
  noDateClientHint: string;
  addAdditionalClient: string;
  remove: string;
  notes: string;
  txNoneLinked: string;
};

export function ConsultationModalForm({
  action,
  deleteAction,
  closeHref,
  redirectOnSuccess,
  redirectOnDeleteSuccess,
  redirectOnError,
  householdId,
  uiLanguage,
  jobs,
  programs,
  types,
  clients,
  transactionOptions,
  labels,
  initial,
  typeDefaults = [],
  clinicOnly = false,
  mode = "log",
  scheduleDuration,
}: {
  action: (formData: FormData) => void | Promise<void>;
  deleteAction?: (formData: FormData) => void | Promise<void>;
  closeHref: string;
  redirectOnSuccess: string;
  /** Success URL after delete; defaults to {@link redirectOnSuccess} when omitted. */
  redirectOnDeleteSuccess?: string;
  redirectOnError: string;
  householdId: string;
  uiLanguage: "en" | "he";
  jobs: JobOption[];
  programs: ProgramOption[];
  types: TypeOption[];
  clients: Array<{ id: string; label: string; isActive: boolean; startDate: string | null; endDate: string | null }>;
  transactionOptions: TherapyTransactionOption[];
  labels: Labels;
  initial?: InitialConsultation;
  /** Job and program consultation-type fees used to prefill amount on log, report, and edit. */
  typeDefaults?: ConsultationTypeDefaultRow[];
  /** When true, omit bank link UI (clinic-only households). */
  clinicOnly?: boolean;
  /** log and report use the payable form. schedule omits amount and requires a time. */
  mode?: "log" | "schedule" | "report" | "edit";
  scheduleDuration?: ScheduleDuration;
}) {
  const scheduling = mode === "schedule";
  const reporting = mode === "report";
  const initialOccurredDate = initial?.occurred_at?.slice(0, 10) ?? "";
  const initialIso = /^\d{4}-\d{2}-\d{2}$/.test(initialOccurredDate) ? initialOccurredDate : "";

  return (
    <ConsultationModalShell title={labels.title} closeHref={closeHref} closeLabel={labels.cancel}>
      <GlobalFormSubmitFeedback />
      <ConsultationOccurredOnProvider initialIso={initialIso}>
      <form action={action} className="grid gap-3 md:grid-cols-2">
        <input type="hidden" name="redirect_on_success" defaultValue={redirectOnSuccess} />
        <input type="hidden" name="redirect_on_error" value={redirectOnError} />
        {initial?.id ? <input type="hidden" name="id" value={initial.id} /> : null}
        {reporting ? <input type="hidden" name="report" value="1" /> : null}

        <ConsultationModalJobProgramFields
          jobs={jobs}
          programs={programs}
          initialJobId={initial?.job_id}
          initialProgramId={initial?.program_id}
          initialTypeId={initial?.consultation_type_id}
          initialAmount={scheduling ? undefined : initial?.amount}
          initialCurrency={scheduling ? undefined : initial?.currency}
          typeDefaults={scheduling ? [] : typeDefaults}
          scheduleDuration={scheduling ? scheduleDuration : undefined}
          inlineDuration={scheduling}
          labels={{
            job: labels.job,
            program: labels.program,
            select: labels.select,
          }}
        >
        <ConsultationTypeSelect types={types} label={labels.type} uiLanguage={uiLanguage} />
        {scheduling || reporting ? (
          <ConsultationModalParticipantsPicker
            column
            clients={clients}
            initialParticipantIds={initial?.participant_ids ?? []}
            labels={{
              clients: labels.clients,
              selectClientPlaceholder: labels.selectClientPlaceholder,
              noDateClientHint: labels.noDateClientHint,
              addAdditionalClient: labels.addAdditionalClient,
              remove: labels.remove,
            }}
          />
        ) : null}
        <div className="md:col-span-2">
          {scheduling || reporting ? (
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block text-xs text-slate-400">{labels.dateTime}</label>
                <div className="mt-1">
                  <ConsultationOccurredAtField
                    name="occurred_at"
                    required
                    timeOptional={reporting}
                    compactDate
                    initialValue={initial?.occurred_at}
                    uiLanguage={uiLanguage}
                    wrapperClassName="flex items-end gap-2"
                    dateInputClassName="h-[38px] shrink-0 rounded-lg border border-slate-600 bg-slate-800 px-2 py-2 text-sm text-slate-100"
                    timeWrapperClassName="grid w-[8.5rem] shrink-0 grid-cols-2 gap-2"
                    selectClassName="w-full min-w-0 rounded-lg border border-slate-600 bg-slate-800 px-2 py-2 text-sm text-slate-100"
                  />
                </div>
              </div>
              {scheduling ? (
                <ConsultationScheduleDurationField />
              ) : (
                <ConsultationAmountFields label={labels.amountLabel} />
              )}
            </div>
          ) : (
            <>
              <label className="block text-xs text-slate-400">{labels.dateTime}</label>
              <div className="mt-1">
                <ConsultationOccurredAtField
                  name="occurred_at"
                  required
                  timeOptional
                  initialValue={initial?.occurred_at}
                  uiLanguage={uiLanguage}
                  wrapperClassName="flex flex-wrap items-end gap-2"
                  dateInputClassName="h-[38px] w-[11.25rem] shrink-0 rounded-lg border border-slate-600 bg-slate-800 px-2 py-2 text-sm text-slate-100"
                  timeWrapperClassName="grid w-[8.5rem] shrink-0 grid-cols-2 gap-2"
                  selectClassName="w-full min-w-0 rounded-lg border border-slate-600 bg-slate-800 px-2 py-2 text-sm text-slate-100"
                />
              </div>
            </>
          )}
        </div>
        {scheduling || reporting ? null : <ConsultationAmountFields label={labels.amountLabel} />}
        {scheduling || reporting ? null : (
        <ConsultationModalParticipantsPicker
          clients={clients}
          initialParticipantIds={initial?.participant_ids ?? []}
          labels={{
            clients: labels.clients,
            selectClientPlaceholder: labels.selectClientPlaceholder,
            noDateClientHint: labels.noDateClientHint,
            addAdditionalClient: labels.addAdditionalClient,
            remove: labels.remove,
          }}
        />
        )}
        </ConsultationModalJobProgramFields>
        <div className="md:col-span-2">
          <label className="block text-xs text-slate-400">{labels.notes}</label>
          <textarea
            name="notes"
            defaultValue={initial?.notes ?? ""}
            className="mt-1 w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100"
          />
        </div>
        {!clinicOnly && !scheduling ? (
          <div className="md:col-span-2">
            <TherapyTransactionLinkSelect
              name="linked_transaction_id"
              householdId={householdId}
              currentId={initial?.linked_transaction_id || null}
              label={labels.linkedTx}
              noneOptionLabel={labels.txNoneLinked}
              transactionOptions={transactionOptions}
            />
          </div>
        ) : (
          <input type="hidden" name="linked_transaction_id" value={initial?.linked_transaction_id ?? ""} />
        )}
        {reporting && initial?.id && deleteAction ? (
          <ConsultationReportActions
            deleteAction={deleteAction}
            saveLabel={labels.save}
            savingLabel={labels.saving}
            deleteLabel={labels.delete}
            deletingLabel={labels.deleting}
            redirectOnDeleteSuccess={redirectOnDeleteSuccess ?? redirectOnSuccess}
          />
        ) : (
        <div className="md:col-span-2 flex flex-wrap items-center gap-3">
          <PendingSubmitButtonWithSpinner
            label={labels.save}
            pendingLabel={labels.saving}
            className="inline-flex items-center rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-60"
          />
          <ConsultationModalCancelLink label={labels.cancel} className="text-sm text-slate-300 hover:text-slate-100" />
        </div>
        )}
      </form>
      </ConsultationOccurredOnProvider>
      {!reporting && initial?.id && deleteAction ? (
        <ConfirmDeleteForm action={deleteAction} className="mt-5 border-t border-slate-700 pt-4">
          <input type="hidden" name="id" value={initial.id} />
          <input
            type="hidden"
            name="redirect_on_success"
            value={redirectOnDeleteSuccess ?? redirectOnSuccess}
          />
          <PendingSubmitButtonWithSpinner
            label={labels.delete}
            pendingLabel={labels.deleting}
            className="inline-flex items-center rounded-lg bg-rose-700 px-4 py-2 text-sm font-semibold text-rose-100 hover:bg-rose-600 disabled:opacity-60"
          />
        </ConfirmDeleteForm>
      ) : null}
    </ConsultationModalShell>
  );
}
