import { NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import { prisma } from "@/lib/auth";
import { deleteS3ObjectFromJobStorage, uploadLoanDocument } from "@/lib/object-storage";
import { revalidatePath } from "next/cache";

export const runtime = "nodejs";

const MAX_FILE_SIZE = 15 * 1024 * 1024;

function parseDocumentDate(raw: string | null): { ok: true; value: Date | null } | { ok: false } {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return { ok: true, value: null };
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return { ok: false };
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, monthIndex, day, 12, 0, 0, 0));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== monthIndex ||
    date.getUTCDate() !== day
  ) {
    return { ok: false };
  }
  return { ok: true, value: date };
}

async function requireHousehold(req: NextRequest) {
  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
  if (!token?.email) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const householdId = token.householdId as string | undefined;
  if (!householdId || token.isSuperAdmin) {
    return { error: NextResponse.json({ error: "Household users only." }, { status: 403 }) };
  }
  return { householdId };
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireHousehold(req);
    if ("error" in auth) return auth.error;
    const { householdId } = auth;

    const { id: loanId } = await context.params;
    const formData = await req.formData();
    const updateDateOnly = formData.get("update_date_only") === "1";
    const dateParsed = parseDocumentDate(formData.get("document_date") as string | null);
    if (!dateParsed.ok) {
      return NextResponse.json({ error: "Invalid document date." }, { status: 400 });
    }

    const loan = await prisma.loans.findFirst({
      where: { id: loanId, household_id: householdId },
      select: {
        id: true,
        document_storage_bucket: true,
        document_storage_key: true,
      },
    });
    if (!loan) return NextResponse.json({ error: "Loan not found." }, { status: 404 });

    if (updateDateOnly) {
      if (!loan.document_storage_key) {
        return NextResponse.json({ error: "Attach a document before setting its date." }, { status: 400 });
      }
      await prisma.loans.updateMany({
        where: { id: loan.id, household_id: householdId },
        data: { document_date: dateParsed.value },
      });
      revalidatePath("/dashboard/loans");
      revalidatePath(`/dashboard/loans/${loan.id}`);
      return NextResponse.json({ ok: true });
    }

    const file = formData.get("file") as File | null;
    if (!file || file.size === 0) {
      return NextResponse.json({ error: "File is required." }, { status: 400 });
    }
    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: "File too large. Max 15 MB." }, { status: 400 });
    }

    const expectedKeyPrefix = `${householdId}/loans/`;
    if (
      loan.document_storage_bucket &&
      loan.document_storage_key &&
      loan.document_storage_key.startsWith(expectedKeyPrefix)
    ) {
      try {
        await deleteS3ObjectFromJobStorage(loan.document_storage_bucket, loan.document_storage_key);
      } catch (e) {
        console.error("Failed to delete previous loan document from S3:", e);
      }
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const stored = await uploadLoanDocument(
      householdId,
      loan.id,
      file.name || "loan-document",
      file.type,
      bytes,
    );

    await prisma.loans.updateMany({
      where: { id: loan.id, household_id: householdId },
      data: {
        document_date: dateParsed.value,
        document_file_name: file.name || "loan-document",
        document_mime_type: file.type || null,
        document_storage_bucket: stored.bucket,
        document_storage_key: stored.key,
        document_storage_url: stored.publicUrl,
        document_uploaded_at: new Date(),
      },
    });

    revalidatePath("/dashboard/loans");
    revalidatePath(`/dashboard/loans/${loan.id}`);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Loan document upload failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Upload failed" },
      { status: 500 },
    );
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireHousehold(req);
    if ("error" in auth) return auth.error;
    const { householdId } = auth;

    const { id: loanId } = await context.params;
    const loan = await prisma.loans.findFirst({
      where: { id: loanId, household_id: householdId },
      select: {
        id: true,
        document_storage_bucket: true,
        document_storage_key: true,
      },
    });
    if (!loan) return NextResponse.json({ error: "Loan not found." }, { status: 404 });

    if (!loan.document_storage_key) {
      return NextResponse.json({ ok: true });
    }

    const expectedKeyPrefix = `${householdId}/loans/`;
    if (!loan.document_storage_key.startsWith(expectedKeyPrefix)) {
      return NextResponse.json({ error: "Invalid storage key." }, { status: 400 });
    }

    if (loan.document_storage_bucket) {
      try {
        await deleteS3ObjectFromJobStorage(loan.document_storage_bucket, loan.document_storage_key);
      } catch (e) {
        console.error("Failed to delete loan document from S3:", e);
        return NextResponse.json({ error: "Could not delete file from storage." }, { status: 502 });
      }
    }

    await prisma.loans.updateMany({
      where: { id: loan.id, household_id: householdId },
      data: {
        document_date: null,
        document_file_name: null,
        document_mime_type: null,
        document_storage_bucket: null,
        document_storage_key: null,
        document_storage_url: null,
        document_uploaded_at: null,
      },
    });

    revalidatePath("/dashboard/loans");
    revalidatePath(`/dashboard/loans/${loan.id}`);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Loan document delete failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Delete failed" },
      { status: 500 },
    );
  }
}
