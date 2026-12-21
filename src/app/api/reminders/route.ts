import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-response";
import { logError, requestId } from "@/lib/structured-log";
import { loadReminderOperations } from "@/lib/reminder-page-data";
import { PageDataError } from "@/lib/dashboard-page-data";
import { getRequestIdentity } from "@/lib/auth";
import { canAccessOperations } from "@/lib/role-access";

export async function GET(request: Request) {
  const identity = await getRequestIdentity();
  if (!identity)
    return NextResponse.json(
      { error: "Nejste přihlášený uživatel." },
      { status: 401 },
    );
  if (!canAccessOperations(identity.membership.role))
    return NextResponse.json(
      { error: "Čtenář nemá přístup k upomínkám." },
      { status: 403 },
    );
  try {
    const page = Number(new URL(request.url).searchParams.get("page") ?? 1);
    return NextResponse.json(await loadReminderOperations(identity, page), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof PageDataError)
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    logError("Přehled upomínek se nepodařilo načíst", error, {
      request_id: requestId(request),
    });
    return apiError(
      request,
      "Přehled upomínek se nepodařilo načíst.",
      500,
      "reminders_overview_read_failed",
    );
  }
}
