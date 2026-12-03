"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState, type FormEvent } from "react";
import { FileUploadField } from "@/components/file-upload-field";
import { HouseholdDateField } from "@/components/household-date-field";
import { ProxiedFileOpenDownloadLinks } from "@/components/file-open-download-links";

const fieldClass =
  "w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-100";

export function LoanDocumentPanel({
  loanId,
  hasFile,
  displayFileName,
  downloadFileName,
  documentDateIso,
  isHebrew,
}: {
  loanId: string;
  hasFile: boolean;
  displayFileName: string | null;
  downloadFileName?: string;
  documentDateIso: string;
  isHebrew: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<"upload" | "date" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [fileReset, setFileReset] = useState(0);

  const copy = isHebrew
    ? {
        title: "מסמך הלוואה",
        help: "העלאת PDF, תמונה או מסמך אחר (עד 15MB). העלאה חדשה מחליפה את הקובץ הקיים.",
        date: "תאריך המסמך",
        dateHelp: "התאריך שמופיע על המסמך, למשל תאריך ההסכם. אפשר להשאיר ריק.",
        attached: "קובץ מצורף",
        chooseFile: "בחרו קובץ תחילה.",
        upload: "העלאה",
        replace: "החלפה",
        uploading: "מעלה…",
        saveDate: "שמירת תאריך",
        savingDate: "שומר…",
        remove: "מחיקת קובץ",
        removing: "מוחק…",
        confirm: "להסיר את המסמך מהאפליקציה ולמחוק אותו מהאחסון? לא ניתן לבטל.",
        uploaded: "המסמך הועלה.",
        dateSaved: "תאריך המסמך נשמר.",
        failed: "הפעולה נכשלה",
        choose: "בחירת קובץ",
        none: "לא נבחר קובץ",
      }
    : {
        title: "Loan document",
        help: "Upload a PDF, image, or other document (max 15 MB). A new upload replaces the current file.",
        date: "Document date",
        dateHelp: "The date on the document, such as the agreement date. Leave blank if unknown.",
        attached: "Attached file",
        chooseFile: "Choose a file first.",
        upload: "Upload",
        replace: "Upload and replace",
        uploading: "Uploading…",
        saveDate: "Save date",
        savingDate: "Saving…",
        remove: "Delete file",
        removing: "Removing…",
        confirm: "Remove this document from the app and delete it from storage? This cannot be undone.",
        uploaded: "Document uploaded.",
        dateSaved: "Document date saved.",
        failed: "Request failed",
        choose: "Choose file",
        none: "No file selected",
      };

  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      const form = event.currentTarget;
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      const intent = submitter instanceof HTMLButtonElement ? submitter.value : "upload";
      const formData = new FormData(form);
      const file = formData.get("file");
      const hasSelectedFile = file instanceof File && file.size > 0;

      if (intent !== "date" && !hasSelectedFile) {
        setError(copy.chooseFile);
        setSuccess(null);
        return;
      }

      setBusy(intent === "date" ? "date" : "upload");
      setError(null);
      setSuccess(null);
      try {
        const body = new FormData();
        body.set("document_date", String(formData.get("document_date") ?? ""));
        if (intent === "date") {
          body.set("update_date_only", "1");
        } else if (file instanceof File) {
          body.set("file", file);
        }
        const res = await fetch(`/api/loans/${loanId}/document`, { method: "POST", body });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setError(typeof data.error === "string" ? data.error : copy.failed);
          return;
        }
        setSuccess(intent === "date" ? copy.dateSaved : copy.uploaded);
        setFileReset((n) => n + 1);
        router.refresh();
      } catch {
        setError(copy.failed);
      } finally {
        setBusy(null);
      }
    },
    [copy, loanId, router],
  );

  const remove = useCallback(async () => {
    if (!window.confirm(copy.confirm)) return;
    setBusy("delete");
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/loans/${loanId}/document`, { method: "DELETE" });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : copy.failed);
        return;
      }
      router.refresh();
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(null);
    }
  }, [copy, loanId, router]);

  return (
    <section className="space-y-3 rounded-lg border border-slate-700/80 bg-slate-950/40 p-4">
      <h2 className="text-lg font-medium text-slate-200">{copy.title}</h2>
      <p className="text-xs text-slate-500">{copy.help}</p>
      {hasFile ? (
        <div className="space-y-2">
          <p className="text-sm text-slate-300">{displayFileName || copy.attached}</p>
          <ProxiedFileOpenDownloadLinks
            downloadApiPath={`/api/loans/${loanId}/download`}
            downloadFileName={downloadFileName}
          />
        </div>
      ) : null}
      <form onSubmit={submit} className="grid gap-4 lg:grid-cols-2">
        <div>
          <label htmlFor="document_date" className="mb-1 block text-xs font-medium text-slate-400">
            {copy.date}
          </label>
          <HouseholdDateField
            id="document_date"
            name="document_date"
            defaultIsoYmd={documentDateIso}
            className={fieldClass}
          />
          <p className="mt-1 text-xs text-slate-500">{copy.dateHelp}</p>
        </div>
        <div className="flex flex-col justify-end gap-2">
          <FileUploadField
            name="file"
            resetSignal={fileReset}
            buttonLabel={copy.choose}
            noFileText={copy.none}
            className="max-w-full"
          />
          <div className="flex flex-wrap items-center gap-2">
            {hasFile ? (
              <button
                type="submit"
                name="intent"
                value="date"
                disabled={busy !== null}
                className="rounded border border-slate-600 px-3 py-1.5 text-xs text-slate-100 hover:bg-slate-800 disabled:opacity-60"
              >
                {busy === "date" ? copy.savingDate : copy.saveDate}
              </button>
            ) : null}
            <button
              type="submit"
              name="intent"
              value="upload"
              disabled={busy !== null}
              className="rounded bg-slate-700 px-3 py-1.5 text-xs text-slate-100 hover:bg-slate-600 disabled:opacity-60"
            >
              {busy === "upload" ? copy.uploading : hasFile ? copy.replace : copy.upload}
            </button>
            {hasFile ? (
              <button
                type="button"
                onClick={remove}
                disabled={busy !== null}
                className="rounded border border-rose-500/50 bg-rose-950/40 px-3 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/50 disabled:opacity-60"
              >
                {busy === "delete" ? copy.removing : copy.remove}
              </button>
            ) : null}
          </div>
        </div>
      </form>
      {error ? (
        <p className="text-xs text-rose-300" role="alert">
          {error}
        </p>
      ) : null}
      {success ? <p className="text-xs text-emerald-300">{success}</p> : null}
    </section>
  );
}
