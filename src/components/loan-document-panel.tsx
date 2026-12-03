"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef, useState, type FormEvent } from "react";
import { FileUploadField } from "@/components/file-upload-field";
import { HouseholdDateField } from "@/components/household-date-field";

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
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [fileReset, setFileReset] = useState(0);

  const copy = isHebrew
    ? {
        title: "מסמך הלוואה",
        help: "PDF, תמונה או מסמך אחר, עד 15MB. שמירת קובץ חדש מחליפה את הקיים.",
        date: "תאריך המסמך",
        dateHelp: "התאריך שעל המסמך. אפשר להשאיר ריק.",
        attached: "קובץ מצורף",
        download: "הורדה",
        chooseFile: "בחרו קובץ תחילה.",
        upload: "העלאה",
        save: "שמירה",
        saving: "שומר…",
        remove: "מחיקה",
        removing: "מוחק…",
        confirm: "למחוק את המסמך מהאפליקציה ומהאחסון? לא ניתן לבטל.",
        uploaded: "המסמך נשמר.",
        dateSaved: "תאריך המסמך נשמר.",
        failed: "הפעולה נכשלה",
        choose: "בחירת קובץ",
        none: "לא נבחר קובץ",
      }
    : {
        title: "Loan document",
        help: "PDF, image, or other file, up to 15 MB. Saving a new file replaces the current one.",
        date: "Document date",
        dateHelp: "The date on the document. Leave blank if unknown.",
        attached: "Attached file",
        download: "Download",
        chooseFile: "Choose a file first.",
        upload: "Upload",
        save: "Save",
        saving: "Saving…",
        remove: "Delete",
        removing: "Deleting…",
        confirm: "Delete this document from the app and from storage? This cannot be undone.",
        uploaded: "Document saved.",
        dateSaved: "Document date saved.",
        failed: "Request failed",
        choose: "Choose file",
        none: "No file selected",
      };

  const openHref = `/api/loans/${loanId}/download?disposition=inline`;
  const downloadHref = `/api/loans/${loanId}/download?disposition=attachment`;

  const submit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      const formData = new FormData(event.currentTarget);
      const file = formData.get("file");
      const hasSelectedFile = file instanceof File && file.size > 0;

      if (!hasSelectedFile && !hasFile) {
        setError(copy.chooseFile);
        setSuccess(null);
        return;
      }

      setBusy("save");
      setError(null);
      setSuccess(null);
      try {
        const body = new FormData();
        body.set("document_date", String(formData.get("document_date") ?? ""));
        if (hasSelectedFile && file instanceof File) {
          body.set("file", file);
        } else {
          body.set("update_date_only", "1");
        }
        const res = await fetch(`/api/loans/${loanId}/document`, { method: "POST", body });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setError(typeof data.error === "string" ? data.error : copy.failed);
          return;
        }
        setSuccess(hasSelectedFile ? copy.uploaded : copy.dateSaved);
        if (fileInputRef.current) fileInputRef.current.value = "";
        setFileReset((n) => n + 1);
        router.refresh();
      } catch {
        setError(copy.failed);
      } finally {
        setBusy(null);
      }
    },
    [copy, hasFile, loanId, router],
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
      if (fileInputRef.current) fileInputRef.current.value = "";
      setFileReset((n) => n + 1);
      router.refresh();
    } catch {
      setError(copy.failed);
    } finally {
      setBusy(null);
    }
  }, [copy, loanId, router]);

  return (
    <section className="space-y-3 rounded-lg border border-slate-700/80 bg-slate-950/40 p-4">
      <div>
        <h2 className="text-lg font-medium text-slate-200">{copy.title}</h2>
        <p className="text-xs text-slate-500">{copy.help}</p>
      </div>
      {hasFile ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-300">
          <a href={openHref} target="_blank" rel="noreferrer" className="text-sky-300 hover:text-sky-200">
            {displayFileName || copy.attached}
          </a>
          <a href={downloadHref} download={downloadFileName} className="text-xs text-slate-400 hover:text-slate-200">
            {copy.download}
          </a>
          <button
            type="button"
            onClick={remove}
            disabled={busy !== null}
            className="text-xs text-rose-300 hover:text-rose-200 disabled:opacity-60"
          >
            {busy === "delete" ? copy.removing : copy.remove}
          </button>
        </p>
      ) : null}
      <form data-skip-global-submit-feedback="" onSubmit={submit} className="grid gap-4 lg:grid-cols-2">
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
            inputRef={fileInputRef}
            resetSignal={fileReset}
            buttonLabel={copy.choose}
            noFileText={copy.none}
            disabled={busy !== null}
            className="max-w-full"
          />
          <button
            type="submit"
            disabled={busy !== null}
            className="w-fit rounded bg-slate-700 px-3 py-1.5 text-xs text-slate-100 hover:bg-slate-600 disabled:opacity-60"
          >
            {busy === "save" ? copy.saving : hasFile ? copy.save : copy.upload}
          </button>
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
