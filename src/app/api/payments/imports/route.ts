import { createHash } from "node:crypto";
import { scopeCsv } from "@/lib/bank-formats/scope-csv";
import { importRequiresReview } from "@/lib/bank-formats/review-policy";
import { statementProblem } from "@/lib/bank-formats/preflight";
import { overlapWarnings } from "@/lib/bank-formats/overlap";
import { pilotOrg, provisioned, pilotCandidate } from "@/lib/pilot/policy";
import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-response";
import { logError, requestId as traceId } from "@/lib/structured-log";
import { canManageInvoices, getRequestIdentity } from "@/lib/auth";
import { detectStatementFormat, resolveGpcStatement } from "@/lib/bank-formats/detect";
import { kbEvidence, statementCurrencies } from "@/lib/bank-formats/coverage";
import { todayInTimeZone } from "@/lib/reminders";
import { canonicalAccount, organizationAccounts } from "@/lib/bank-accounts";
import { detectOwnTransfer } from "@/lib/payment-unrelated-rows";
import { bankName } from "@/lib/bank-formats/registry";
import { parseCsvStatement } from "@/lib/csv-statement-parser";
import { parseCamtStatement } from "@/lib/camt-statement-parser";
import { assistanceFlags } from "@/lib/payment-assistance-flags";
import {
  proposePaymentMatch,
  resolveBatchConflicts,
  type MatchableInvoice,
} from "@/lib/payment-matching";
import { numericInvoiceNumber } from "@/lib/invoice-number";
import { applyAutoBookingPolicy, assignStatementPayments, type AutoBookingPolicy } from "@/lib/statement-assignment";
import { detectStatementAccountMismatch, normalizeVariableSymbol, resolveConfiguredAccountForCurrencies, statementCurrencyFor } from "@/lib/payment-import";
import { isSameOriginMutation } from "@/lib/request-security";
import type { Json } from "@/types/database";
import { canUseGpcImport } from "@/lib/gpc-feature";

const MAX_FILE_BYTES = 5 * 1024 * 1024;

function requestId() {
  return crypto.randomUUID();
}

export async function GET(request: Request) {
  const id = requestId();
  const identity = await getRequestIdentity();
  if (!identity)
    return NextResponse.json(
      { error: "Nejste přihlášený uživatel.", request_id: id },
      { status: 401 },
    );
  const url = new URL(request.url);
  if (url.searchParams.get("accounts")==="1") {
    if (!canManageInvoices(identity.membership.role) || identity.support) return new Response(null,{status:403});
    const org=identity.membership.organization_id;
    const [main,other]=await Promise.all([
      identity.service.from("organizations").select("bank_account_czk,bank_account_eur").eq("id",org).single(),
      identity.service.from("organization_bank_accounts").select("account,currency",{count:"exact"}).eq("organization_id",org),
    ]);
    if(main.error||other.error||!main.data||other.count!==other.data?.length)return apiError(request,"Účty firmy nelze načíst.",503,"statement_accounts_unavailable");
    const choices=new Map<string,string>();
    for(const row of organizationAccounts(main.data,other.data??[])){
      const iban=canonicalAccount(row.account);
      if(iban)choices.set(iban,row.account);
    }
    return NextResponse.json({accounts:Array.from(choices.values())},{headers:{"Cache-Control":"private, no-store"}});
  }
  const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
  const pageSize = 20;
  const from = (page - 1) * pageSize;
  const { data, error, count } = await identity.service
    .from("bank_statement_imports")
    .select(
      "id, original_filename, source_format, statement_account, status, revision, account_mismatch, entry_count, accepted_count, ignored_count, error_count, created_at, committed_at",
      { count: "exact" },
    )
    .eq("organization_id", identity.membership.organization_id)
    .order("created_at", { ascending: false })
    .range(from, from + pageSize - 1);
  if (error) {
    logError("Archiv importů se nepodařilo načíst", error, { request_id: id });
    return apiError(request, "Archiv importů se nepodařilo načíst.", 500, "statement_archive_read_failed");
  }
  return NextResponse.json({
    imports: data ?? [],
    page,
    page_size: pageSize,
    total: count ?? 0,
    can_manage:
      canManageInvoices(identity.membership.role) &&
      canUseGpcImport(identity.membership.role),
    request_id: id,
  });
}

export async function POST(request: Request) {
  const id = requestId();
  if (!isSameOriginMutation(request))
    return NextResponse.json(
      { error: "Požadavek pochází z nepovoleného webu.", request_id: id },
      { status: 403 },
    );
  const identity = await getRequestIdentity();
  if (!identity)
    return NextResponse.json(
      { error: "Nejste přihlášený uživatel.", request_id: id },
      { status: 401 },
    );
  if (!canManageInvoices(identity.membership.role))
    return NextResponse.json(
      { error: "Nemáte oprávnění importovat bankovní výpisy.", request_id: id },
      { status: 403 },
    );
  if (!canUseGpcImport(identity.membership.role))
    return NextResponse.json(
      { error: "GPC import zatím není pro vaši roli zapnutý.", request_id: id },
      { status: 403 },
    );
  const form = await request.formData().catch(() => null);
  let file = form?.get("file");
  let fioAccount: string | undefined;
  if (form?.has("fioDay")) {
    const day = form.get("fioDay");
    if (file || form.has("csvLayout") || typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day))
      return NextResponse.json({error:"Vyberte jeden uzavřený den.", request_id:id}, {status:400});
    const { fioAvailable, pilotStatement } = await import("@/lib/bank-formats/fio-pilot");
    if (!fioAvailable(identity)) return NextResponse.json({error:"Připojení Fio není aktivní.", request_id:id}, {status:403});
    try {
      const statement = await pilotStatement(identity, day);
      file = statement.file;
      fioAccount = statement.account;
    } catch {
      logError("Načtení výpisu Fio selhalo", "fio_read_failed", { request_id: traceId(request) });
      return apiError(request, "Výpis Fio nelze ověřit. Zkontrolujte účet a datum nebo zkuste znovu za minutu.", 503, "fio_read_failed");
    }
  }
  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: "Vyberte soubor výpisu (GPC nebo CSV).", request_id: id },
      { status: 400 },
    );
  }

  if (file.size < 1 || file.size > MAX_FILE_BYTES)
    return NextResponse.json(
      { error: "Soubor výpisu musí mít nejvýše 5 MB.", request_id: id },
      { status: 413 },
    );
  const bytes = new Uint8Array(await file.arrayBuffer());
  // Formát podle obsahu, ne podle přípony (src/lib/bank-formats/detect.ts).
  const detectedFormat = detectStatementFormat(bytes, file.name);
  const sourceFormat = detectedFormat === "camt053" && !assistanceFlags(identity.membership.organization_id).camt ? null : detectedFormat;
  if (!sourceFormat) {
    return NextResponse.json(
      { error: statementProblem(bytes) ?? (detectedFormat === "camt053" ? "Import CAMT.053 není pro tuto firmu aktivní. Vyberte GPC nebo CSV." : "Soubor nevypadá jako výpis ve formátu GPC ani CSV."), request_id: id },
      { status: 400 },
    );
  }

  try {
    const org = identity.membership.organization_id;
    const [
      { data: company, error: companyError },
      { data: knownAccounts, error: accountError },
      { data: extraAccountRows, error: extraAccountError },
    ] = await Promise.all([
      identity.service
        .from("organizations")
        .select("bank_account_czk, bank_account_eur, auto_booking")
        .eq("id", org)
        .single(),
      identity.service
        .from("counterparty_payment_accounts")
        .select("account_number, counterparty_ico")
        .eq("organization_id", org),
      identity.service
        .from("organization_bank_accounts")
        .select("account, currency")
        .eq("organization_id", org),
    ]);
    if (companyError || accountError || extraAccountError)
      throw new Error("Databázová konfigurace plateb není dostupná.");

    const extraAccounts = extraAccountRows ?? [];
    // GPC se čte „klíčem“ banky, ke které výpis patří (registr bank).
    const gpc = sourceFormat === "gpc" ? resolveGpcStatement(bytes, organizationAccounts(company, extraAccounts)) : null;
    const layout = form?.get("csvLayout");
    if (layout !== null && layout !== undefined && (sourceFormat !== "csv" || typeof layout !== "string" || layout.length>2048))
      throw Error("Neplatné nastavení CSV.");
    const custom = typeof layout === "string" ? (()=>{try{return JSON.parse(layout)}catch{return null}})() : undefined;
    if (typeof layout === "string" && (!custom?.map || !Number.isInteger(custom.headerLine)))
      throw Error("Neplatné nastavení sloupců.");
    const parsed = gpc ? gpc.parsed : sourceFormat === "csv" ? parseCsvStatement(bytes, custom) : parseCamtStatement(bytes);
    // GPC nemá pole měny. Měnu určí účet firmy, ke kterému výpis patří
    // (eurový účet → EUR). Dřív byl každý GPC výpis v CZK, takže 1 000 EUR
    // zaplatilo fakturu na 1 000 Kč. Neznámý účet zůstává v CZK, ale import
    // hlásí neshodu účtu a automatika ho bez člověka nezaúčtuje.
    const csvIds=sourceFormat==="csv" ? scopeCsv(parsed,fioAccount ?? custom?.account,organizationAccounts(company,extraAccounts)) : null;
    const currencies = statementCurrencies(parsed.accountNumber, organizationAccounts(company, extraAccounts));
    const statementCurrency = currencies.length === 1 ? currencies[0] : null;
    const evidence = gpc?.verified && gpc.bankCode === "0100" && gpc.dialect === "km" ? kbEvidence(bytes) : null;
    const coverage = evidence && evidence.date <= todayInTimeZone() && statementCurrency && !parsed.totals.errors ? evidence : null;
    if (sourceFormat === "gpc") {
      if (currencies.length > 1) throw Error("Účet má několik měn. Nahrajte CSV s uvedenou měnou každé platby.");
      if (statementCurrency && statementCurrency !== "CZK")
        for (const entry of parsed.entries) if (entry.payment) entry.payment.currency = statementCurrency;
    }

    const dates = parsed.payments.map(p=>p.booked_on).sort();
    const previous = [];
    let incompleteHistory=false;
    if (dates.length) {
      for (let offset=0;offset<10000;offset+=500) {
        const {data:history,error:historyError,count}=await identity.service.from("bank_payments")
          .select("external_id,booked_on,amount,currency,variable_symbol",{count:"exact"})
          .eq("organization_id",org).gte("booked_on",dates[0]).lte("booked_on",dates[dates.length-1])
          .order("id").range(offset,offset+499);
        if (historyError || !history || count===null) { incompleteHistory=true; break; }
        previous.push(...history);
        if (previous.length>=count) break;
        if (history.length<500 || offset===9500) { incompleteHistory=true; break; }
      }
    }
    const warnings=overlapWarnings(parsed.payments,previous);
    // Bez účtu výpisu (běžné CSV) nebo bez úplných dat vždy jen ke kontrole.
    let reviewOnly = Boolean(fioAccount) || importRequiresReview({
      sourceFormat,
      statementAccount: parsed.accountNumber,
      customLayout: !!custom,
      incompleteHistory,
      gpcCoverageVerified: !!coverage,
      hasReversals: parsed.entries.some(row => row.transactionCode === "4" || row.transactionCode === "5"),
    });
    if (custom) for(const payment of parsed.payments) payment.counterparty_account_verified=false;
    const invoices: MatchableInvoice[] = [];
    for (let from = 0; from <= 10_000; from += 1000) {
      const { data, error } = await identity.service
        .from("invoices")
        .select(
          "id, invoice_number, counterparty_name, counterparty_ico, variable_symbol, currency, amount, paid_amount, due_date, issue_date",
        )
        .eq("organization_id", org)
        .in("status", ["pending", "overdue"])
        .order("id")
        .range(from, from + 999);
      if (error) throw new Error("Otevřené faktury se nepodařilo načíst.");
      if (from === 10_000 && data?.length) throw new Error("Organizace má přes 10 000 otevřených faktur. Automatické návrhy nelze bezpečně sestavit z neúplného seznamu.");
      invoices.push(
        ...(data ?? []).map((invoice) => ({
          ...invoice,
          amount: Number(invoice.amount),
          paid_amount: Number(invoice.paid_amount),
        })),
      );
      if ((data?.length ?? 0) < 1000) break;
    }
    const icoByAccount = new Map<string, string[]>();
    for (const known of knownAccounts ?? [])
      icoByAccount.set(known.account_number, [
        ...(icoByAccount.get(known.account_number) ?? []),
        known.counterparty_ico,
      ]);
    const invoicesByVs = new Map<string, MatchableInvoice[]>();
    const invoicesByCounterparty = new Map<string, MatchableInvoice[]>();
    for (const invoice of invoices) {
      const vsKey = `${invoice.currency}:${normalizeVariableSymbol(invoice.variable_symbol)}`;
      if (normalizeVariableSymbol(invoice.variable_symbol))
        invoicesByVs.set(vsKey, [...(invoicesByVs.get(vsKey) ?? []), invoice]);
      // A payer often writes the invoice NUMBER into the payment's VS when
      // the invoice itself has no separate variable_symbol -- e.g. a
      // template that never surfaces a "Variabilní symbol" field at all, so
      // it's never captured and stays empty. Registering the invoice under
      // this second key too is what lets proposePaymentMatch (which already
      // checks both fields) actually see it as a candidate in the first
      // place; see matchesVariableSymbol in payment-matching.ts.
      // Separators allowed ("2026/001" → VS 2026001), see invoice-number.ts.
      const numericNumber = numericInvoiceNumber(invoice.invoice_number);
      const numberKey = `${invoice.currency}:${normalizeVariableSymbol(numericNumber)}`;
      if (!normalizeVariableSymbol(invoice.variable_symbol) && numericNumber)
        invoicesByVs.set(numberKey, [...(invoicesByVs.get(numberKey) ?? []), invoice]);
      const counterpartyKey =
        invoice.counterparty_ico || invoice.counterparty_name;
      invoicesByCounterparty.set(counterpartyKey, [
        ...(invoicesByCounterparty.get(counterpartyKey) ?? []),
        invoice,
      ]);
    }
    // Decide the statement as a whole first: one payment pays one invoice, and
    // no invoice is claimed twice. Only what this pass declines to judge falls
    // through to the row-by-row matcher below (partial payments, and one
    // payment covering a combination of invoices).
    // Invoices this statement's symbols point at but which are already settled.
    // Fetched by the symbols actually present in the file, so the query stays
    // bounded by the statement rather than by the size of the paid ledger.
    const quotedSymbols = [
      ...new Set(
        parsed.payments.flatMap((payment) => {
          const normalized = normalizeVariableSymbol(payment.variable_symbol);
          return normalized ? [normalized, payment.variable_symbol] : [];
        }),
      ),
    ].filter((value): value is string => Boolean(value));
    const settledInvoices: MatchableInvoice[] = [];
    for (let at=0;at<quotedSymbols.length;at+=200) {
      const symbols=quotedSymbols.slice(at,at+200);
      const columns =
        "id, invoice_number, counterparty_name, counterparty_ico, variable_symbol, currency, amount, paid_amount, due_date, issue_date";
      const [bySymbol, byNumber] = await Promise.all([
        identity.service.from("invoices").select(columns)
          .eq("organization_id", org).eq("status", "paid")
          .in("variable_symbol", symbols).limit(500),
        identity.service.from("invoices").select(columns)
          .eq("organization_id", org).eq("status", "paid")
          .in("invoice_number", symbols).limit(500),
      ]);
      if (bySymbol.error || byNumber.error || bySymbol.data?.length===500 || byNumber.data?.length===500) reviewOnly=true;
      for (const invoice of [...(bySymbol.data ?? []), ...(byNumber.data ?? [])])
        settledInvoices.push({
          ...invoice,
          amount: Number(invoice.amount),
          paid_amount: Number(invoice.paid_amount),
        });
    }
    // Převod mezi vlastními účty (protiúčet je účet firmy nebo účet tohoto
    // výpisu) automatika nepřiřazuje: se shodným VS by ho jinak zaúčtovala
    // jako platbu zákazníka. Rozhoduje jen protiúčet, ne jméno. Řádek zůstane
    // ke kontrole a v náhledu se nabídne jako „Nesouvisí s fakturami“.
    const ownAccounts = [
      ...organizationAccounts(company, extraAccounts).map((item) => item.account),
      ...(parsed.accountNumber ? [parsed.accountNumber] : []),
    ];
    const isOwnAccountTransfer = (payment: { amount: number; counterparty_account?: string | null }) =>
      detectOwnTransfer({
        disposition: "accepted",
        amount: payment.amount,
        counterparty_name: null,
        counterparty_account: payment.counterparty_account ?? null,
        // Vyřazení jen posílá řádek k ruční kontrole, takže tady stačí i
        // neověřené číslo, které vypadá jako vlastní účet (opatrnější směr).
        counterparty_account_verified: true,
      }, { ownAccounts })?.kind === "account";
    // Co smí firma zaúčtovat bez člověka (nová firma jen podle VS); databáze
    // to při zaúčtování vynucuje znovu.
    const bookingPolicy = (company.auto_booking ?? "vs") as AutoBookingPolicy;
    const pilot = pilotOrg(org);
    const consent = pilot ? await identity.service.from("organizations")
      .select("pilot_approved_at").eq("id", org).single() : null;
    const approved = !!consent?.data?.pilot_approved_at && provisioned(org) && bookingPolicy === "vs" &&
      gpc?.verified === true && gpc.bankCode === "0100" && gpc.dialect === "km" &&
      !!parsed.accountNumber && parsed.totals.errors === 0 &&
      !!statementCurrencyFor(parsed.accountNumber, company, extraAccounts);
    const assignments = applyAutoBookingPolicy(assignStatementPayments(
      parsed.entries.flatMap((entry) =>
        entry.payment && entry.disposition === "accepted" && !isOwnAccountTransfer(entry.payment)
          ? [{ key: entry.fingerprint, ...entry.payment }]
          : [],
      ),
      invoices,
      icoByAccount,
      settledInvoices,
    ), bookingPolicy);
    const debitAccounts = organizationAccounts(company, extraAccounts);
    const allowDebit = pilot && parsed.accountNumber && !parsed.totals.errors &&
      (sourceFormat === "csv" || (coverage && !parsed.entries.some(e => ["4","5"].includes(e.transactionCode ?? ""))));
    const entries = resolveBatchConflicts(parsed.entries.map((entry) => {
      const historyIcos = entry.payment && entry.payment.counterparty_account_verified !== false
        ? (icoByAccount.get(entry.payment.counterparty_account ?? "") ?? [])
        : [];
      const assigned = assignments.get(entry.fingerprint)?.proposal ?? null;
      const vsMatches = entry.payment
        ? (invoicesByVs.get(
            `${entry.payment.currency}:${normalizeVariableSymbol(entry.payment.variable_symbol)}`,
          ) ?? [])
        : [];
      const directProposal = entry.payment
        ? proposePaymentMatch(entry.payment, vsMatches, historyIcos)
        : null;
      const relevant = new Map<string, MatchableInvoice>();
      for (const invoice of vsMatches) {
        relevant.set(invoice.id, invoice);
        for (const grouped of invoicesByCounterparty.get(
          invoice.counterparty_ico || invoice.counterparty_name,
        ) ?? [])
          relevant.set(grouped.id, grouped);
      }
      for (const ico of historyIcos)
        for (const grouped of invoicesByCounterparty.get(ico) ?? [])
          relevant.set(grouped.id, grouped);
      const candidate =
        assigned ??
        (directProposal?.kind === "exact" || directProposal?.kind === "ambiguous"
          ? directProposal
          : entry.payment
            ? proposePaymentMatch(
                entry.payment,
                [...relevant.values()],
                historyIcos,
              )
            : null);
      const warning=entry.payment && warnings.get(entry.payment.external_id);
      const proposal = warning
        ? {kind:"ambiguous",confidence:"review",reason:warning,invoiceIds:candidate?.invoiceIds??[]}
        : reviewOnly && candidate?.confidence === "safe"
        ? {...candidate, confidence:"review" as const, reason:"Zkontrolujte formát výpisu, účet a částku. " + candidate.reason}
        : pilot
        ? pilotCandidate(candidate, entry.payment, vsMatches, approved && !!entry.payment && !isOwnAccountTransfer(entry.payment))
        : bookingPolicy === "off" && candidate?.confidence === "safe"
        ? { ...candidate, confidence: "review" as const, reason: `Ke kontrole: ${candidate.reason}` }
        : candidate;
      // Keep debits out of receipt proposals and allocations. Only retain evidence
      // for an identified account, with a separate, stable transaction namespace.
      const debit = allowDebit && entry.disposition === "ignored" ? entry.debit : undefined;
      const currency = sourceFormat === "gpc" ? statementCurrency : debit?.currency;
      const outgoing = debit && currency && !isOwnAccountTransfer(debit) &&
        (sourceFormat === "gpc" || debitAccounts.some(a => canonicalAccount(a.account) === parsed.accountNumber && a.currency === currency))
        ? debit : undefined;
      const movement = entry.payment ?? outgoing;
      const debitId = outgoing ? createHash("sha256").update(JSON.stringify([sourceFormat,parsed.accountNumber,outgoing.external_id])).digest("hex") : null;
      return {
        line_number: entry.line,
        record_type: entry.recordType,
        fingerprint: debitId ?? entry.fingerprint,
        ...(sourceFormat === "camt053" ? { bank_reference: entry.payment?.bank_reference ?? null, provenance: entry.provenance ?? null } : {}),
        disposition: entry.disposition,
        reason: entry.reason ?? null,
        ...(csvIds?.size && entry.payment ? {csv_original_id:csvIds.get(entry.payment.external_id)} : {}),
        external_id: debitId ? "out:"+debitId : movement?.external_id ?? null,
        booked_on: movement?.booked_on ?? null,
        amount: outgoing ? -outgoing.amount : movement?.amount ?? null,
        currency: outgoing ? currency : movement?.currency ?? null,
        variable_symbol: movement?.variable_symbol ?? null,
        counterparty_name: movement?.counterparty_name ?? null,
        counterparty_account: movement?.counterparty_account ?? null,
        counterparty_account_verified: movement?.counterparty_account_verified ?? true,
        note: movement?.note ?? null,
        proposal_kind: proposal?.kind ?? null,
        proposal_confidence: proposal?.confidence ?? null,
        proposal_reason: proposal?.reason ?? null,
        proposed_invoice_ids: proposal?.invoiceIds ?? [],
      };
    }));
    const paymentCurrencies = parsed.payments.map((payment) => payment.currency);
    const accountMismatch = detectStatementAccountMismatch({
      statementAccountNumber: parsed.accountNumber,
      paymentCurrencies,
      company,
      extraAccounts,
    });
    const expectedAccount = resolveConfiguredAccountForCurrencies(paymentCurrencies, company, extraAccounts, parsed.accountNumber);
    const storagePath = `${org}/${parsed.fileHash}.${sourceFormat}`;
    const { error: storageError } = await identity.service.storage
      .from("bank-statements")
      .upload(storagePath, bytes, {
        contentType: sourceFormat === "csv" ? "text/csv" : "application/octet-stream",
        upsert: false,
      });
    if (storageError && !/already exists|duplicate/i.test(storageError.message))
      throw new Error(
        "Originální soubor se nepodařilo uložit do soukromého archivu.",
      );
    const { data, error } = await identity.service.rpc(
      sourceFormat === "camt053" ? "create_camt_statement_preview" : sourceFormat==="csv" ? "create_csv_statement_preview" : "create_bank_statement_preview",
      {
        target_org: org,
        actor_user: identity.user.id,
        import_data: {
          source_format: sourceFormat,
          original_filename: file.name,
          file_hash: parsed.fileHash,
          storage_path: storagePath,
          statement_account: parsed.accountNumber,
          period_from: coverage?.previous,
          period_to: coverage?.date,
          account_mismatch: accountMismatch,
          accepted_count: parsed.totals.accepted,
          ignored_count: parsed.totals.ignored,
          error_count: parsed.totals.errors,
          automation_mode: !reviewOnly && (!pilot || (approved && !accountMismatch)) && sourceFormat !== "camt053" && process.env.PAYMENT_RECONCILIATION_MODE === "automatic" ? "automatic" : "shadow",
        },
        entry_rows: entries as unknown as Json,
      },
    );
    if (error) {
      if(error.message.includes("csv_account_changed")) throw Error("Tento soubor již byl nahrán s jinou volbou účtu. Zkontrolujte původní výpis v historii.");
      // Content-addressed paths are shared by concurrent imports. A failed
      // request must not delete the original another request just committed.
      throw new Error(
        error.message.includes("invalid")
          ? "Výpis obsahuje neplatná data."
          : "Náhled importu se nepodařilo bezpečně uložit.",
      );
    }
    const result = data as {
      id: string;
      revision: number;
      duplicate: boolean;
      status: string;
      totals?: typeof parsed.totals;
      total_entries?: number;
      entries?: typeof entries;
    };
    // Audit: z jaké banky a jakým klíčem se výpis četl.
    const { error: dialectError } = await identity.service.from("bank_statement_imports")
      .update({
        ...(!result.duplicate && gpc ? { statement_currency: statementCurrency } : {}),
        ...(!result.duplicate && coverage && !accountMismatch ? { opening_minor: coverage.opening, closing_minor: coverage.closing, coverage_verified: true } : {}),
        ...(!reviewOnly && pilot && !result.duplicate && approved && !accountMismatch && process.env.PAYMENT_RECONCILIATION_MODE === "automatic" ? {pilot_metered:true} : {}), bank_code: gpc?.bankCode ?? null, format_dialect: gpc ? gpc.dialect : sourceFormat })
      .eq("id", result.id).eq("organization_id", org);
    if (dialectError) logError("Banku výpisu se nepodařilo zapsat", dialectError, { import_id: result.id });
    // Book the safe rows now, rather than leaving them for the cron.
    //
    // The unattended worker runs only from the Vercel cron, so on any other
    // deployment -- a local dev server included -- a statement full of decided
    // rows simply sat there looking like it was waiting for a human. Running it
    // here makes the import itself the trigger; the cron stays as the retry for
    // whatever this pass could not finish. A failure must never fail the import:
    // the preview is already stored and the worker will come back to it.
    // Outside the pilot, deliberately NOT gated on `!result.duplicate`: re-uploading the same file
    // is the normal way to retry, and the second upload is exactly when a
    // statement that never got booked most needs to be. The RPC skips entries
    // that already carry a payment, so running it again is harmless.
    if (!reviewOnly && (!pilot || (approved && !accountMismatch && !result.duplicate && !dialectError)) && sourceFormat !== "camt053" && process.env.PAYMENT_RECONCILIATION_MODE === "automatic" && result.status === "review") {
      const { error: bookingError } = await identity.service.rpc("reconcile_bank_statement", {
        target_org: org,
        actor_user: identity.user.id,
        target_import: result.id,
        expected_revision: result.revision,
        automatic_only: true,
      });
      if (bookingError)
        console.warn(
          JSON.stringify({ event: "import_autobook_failed", request_id: id, import_id: result.id, message: bookingError.message }),
        );
    }

    const previewEntries = result.entries ?? entries.slice(0, 50);
    const previewInvoiceIds = new Set(
      previewEntries.flatMap((entry) => entry.proposed_invoice_ids),
    );
    return NextResponse.json(
      {
        import: result,
        account_mismatch: accountMismatch,
        statement_account: parsed.accountNumber,
        // Banka výpisu a zda je její formát ověřený (neověřená = párování jen podle VS).
        statement_bank: gpc ? { code: gpc.bankCode, name: bankName(gpc.bankCode), verified: gpc.verified, warning: gpc.verified && !coverage ? "Období, měnu nebo součty výpisu nelze ověřit. Platby zkontrolujte ručně." : null } : null,
        expected_account: expectedAccount,
        totals: result.totals ?? parsed.totals,
        entries: previewEntries,
        // Settled invoices are included so a "this is already paid" proposal can
        // name the invoice it is warning about instead of showing a bare id.
        proposal_invoices: [...invoices, ...settledInvoices].filter(
          (invoice) => previewInvoiceIds.has(invoice.id),
        ),
        total_entries: result.total_entries ?? entries.length,
        request_id: id,
      },
      { status: result.duplicate ? 200 : 201 },
    );
  } catch (cause) {
    return NextResponse.json(
      {
        error:
          cause instanceof Error
            ? cause.message
            : "Výpis se nepodařilo zpracovat.",
        request_id: id,
      },
      { status: 400 },
    );
  }
}
