import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { requireVerifiedUser } from "@/lib/requestAuth.server";
import { readBrowserSession } from "@/lib/browserAgent.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function safeCell(value: unknown): string {
  const text = String(value ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, " ").trim().slice(0, 1000);
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

export async function GET(req: NextRequest) {
  const auth = await requireVerifiedUser(req);
  if (auth.response) return auth.response;
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!UUID.test(id)) {
    return NextResponse.json({ error: "A valid task ID is required." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  const session = await readBrowserSession(auth.user.id, id);
  if (!session) {
    return NextResponse.json({ error: "No browser session." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "KYVORIX AI";
  workbook.created = new Date();

  const summary = workbook.addWorksheet("Summary");
  summary.columns = [{ width: 22 }, { width: 88 }];
  summary.addRow(["Field", "Value"]).font = { bold: true };
  summary.addRows([
    ["Status", safeCell(session.status)],
    ["Final URL", safeCell(session.url ?? "")],
    ["Started At", safeCell(session.createdAt ?? "")],
    ["Updated At", safeCell(session.updatedAt ?? "")],
    ["Steps Count", session.steps.length],
    ["Answer", safeCell(session.answer ?? "")],
  ]);

  const steps = workbook.addWorksheet("Steps");
  steps.columns = [{ width: 8 }, { width: 16 }, { width: 72 }, { width: 14 }];
  steps.addRow(["#", "Status", "Step", "Screenshot #"]).font = { bold: true };
  session.steps.forEach((step, index) => {
    steps.addRow([index + 1, safeCell(step.state), safeCell(step.label), step.shot ?? ""]);
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const safeHost = (() => {
    try { return (new URL(session.url || "").hostname || "session").replace(/[^a-z0-9.-]/gi, "_").slice(0, 40); } catch { return "session"; }
  })();

  return new Response(new Uint8Array(buffer as ArrayBuffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="kyvorix-browser-${safeHost}.xlsx"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
