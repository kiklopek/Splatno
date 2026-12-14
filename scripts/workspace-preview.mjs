// Presentation audit with synthetic data. No writes to production services.
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import { cp } from "node:fs/promises";
import { scenarioSummary } from "../scripts/dashboard-design-fixtures.mjs";
import {
  invoicePage,
  invoiceTotals,
  initialQuery,
} from "../scripts/invoices-design-fixtures.mjs";
import { reportsFixture } from "../scripts/reports-design-fixtures.mjs";
if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "preview")
  throw Error("Preview only");
const root = process.cwd(),
  dir = resolve(".cache/preview-workspace"),
  out = resolve(".cache/workspace-out");
await mkdir(dir, { recursive: true });
const company = {
  name: "Ukázková firma s.r.o.",
  ico: "12345678",
  dic: "CZ12345678",
  registered_address: "Dlouhá 25, 110 00 Praha",
  operating_address: "",
  data_box_id: "abc1234",
  phone: "+420 777 123 456",
  email: "fakturace@example.invalid",
  bank_account_czk: "123456789/0100",
  bank_account_eur: "",
  vat_payer: true,
  revision: 1,
};
const settings = {
  company,
  bank_accounts: [],
  draft_scope: "design-audit",
  members: [
    {
      id: "audit-admin",
      email: "anna@example.invalid",
      role: "admin",
      active: true,
      current: true,
      created_at: "2026-10-01T10:00:00Z",
    },
    {
      id: "audit-member",
      email: "velmi.dlouhy.kontakt.ucetniho@example.invalid",
      role: "accounting",
      active: true,
      current: false,
      created_at: "2026-10-01T10:00:00Z",
    },
  ],
  access_events: [],
  current_role: "admin",
  registration_path: null,
  support_sessions: [],
};
const customers = {
  can_manage: true,
  customers: Array.from({ length: 6 }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    name: [
      "WOOD & PAPER a.s.",
      "Marland s.r.o.",
      "Mezinárodní stavební a obchodní společnost s velmi dlouhým názvem s.r.o.",
    ][i % 3],
    ico: "12345678",
    dic: "CZ12345678",
    address: company.registered_address,
    email: "fakturace.dlouhy.kontakt@example.invalid",
    phone: company.phone,
    notes: null,
    total_invoiced: 266189 + i * 1000,
    outstanding: 243686.58,
    overdue_amount: 243686.58,
    overdue_count: 1,
    invoice_count: 3,
    last_invoice_date: "2026-10-19",
    reminder_policy_name: "Výchozí upomínky",
  })),
};
const summary = scenarioSummary("normal"),
  invoices = invoicePage(),
  report = reportsFixture();
await writeFile(
  resolve(dir, "index.html"),
  '<!doctype html><html lang="cs"><title>Splatno · Ukázková data</title><meta name="robots" content="noindex"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div><div style="background:#173f30;color:white;padding:14px;text-align:center;font:14px system-ui">Náhled Splatna · Ukázková data · Ukládání a odesílání je vypnuté.</div><script type="module" src="/entry.tsx"></script></html>',
);
await writeFile(
  resolve(dir, "link.tsx"),
  "import React from'react';export default function Link({children,prefetch:_p,scroll:_s,...props}){return React.createElement('a',props,children)}",
);
await writeFile(
  resolve(dir, "image.tsx"),
  "import React from'react';export default function Image({children,fill:_f,priority:_p,preload:_pr,unoptimized:_u,...props}){return React.createElement('img',props)}",
);
await writeFile(
  resolve(dir, "navigation.tsx"),
  "export function usePathname(){return location.pathname}export function useSearchParams(){return new URLSearchParams(location.search)}export function useRouter(){return{push:url=>location.assign(url),replace:url=>history.replaceState(null,'',url),prefetch:()=>{},refresh:()=>{}}}",
);
await writeFile(
  resolve(dir, "entry.tsx"),
  `
import React from'react';import{createRoot}from'react-dom/client';
import '${root}/src/app/globals.css';import '${root}/src/app/minimal.css';import '${root}/src/app/styles/responsive.css';
import '${root}/src/app/styles/invoice-cards.css';
import Create from '@/app/(workspace)/invoices/create/page';import Import from '@/app/(workspace)/invoices/import/page';import New from '@/app/(workspace)/invoices/new/page';import {InvoiceDetailClient} from '@/app/(workspace)/invoices/[id]/invoice-detail-client';import {PaymentsClient} from '@/app/(workspace)/invoices/payments/payments-client';import {SubscriptionClient} from '@/app/(workspace)/predplatne/subscription-client';
import{AppShell}from'${root}/src/components/layout/app-shell';import{WorkspaceDataProvider}from'${root}/src/components/workspace-data-provider';import{ToastProvider}from'${root}/src/components/toast';
import{PaymentsArchiveClient}from'${root}/src/app/(workspace)/invoices/payments/archive/payments-archive-client';import InvoiceArchivePage from'${root}/src/app/(workspace)/invoices/archive/page';import{NotificationsClient}from'${root}/src/app/(workspace)/notifications/notifications-client';import{CustomersClient}from'${root}/src/app/(workspace)/customers/customers-client';import{SettingsClient}from'${root}/src/app/(workspace)/settings/settings-client';import{RemindersClient}from'${root}/src/app/(workspace)/reminders/reminders-client';import{DashboardClient}from'${root}/src/app/(workspace)/dashboard/dashboard-client';import{InvoicesClient}from'${root}/src/app/(workspace)/invoices/invoices-client';import{ReportsClient}from'${root}/src/app/(workspace)/reports/reports-client';import{defaultReminderTemplates}from'${root}/src/lib/reminder-defaults';
const company=${JSON.stringify(company)},settings=${JSON.stringify(settings)},customers=${JSON.stringify(customers)};
const reminders={settings:{active:true,days:[-3,0,7,14],templates:Object.fromEntries(Object.entries(defaultReminderTemplates).map(([k,v])=>[k,{...v,reply_to:null,cc:[]}])) ,last_change:null},operations:{can_run:true,upcoming:[],failed:[],recent:[],automation_run:null},company,policies:[{id:'default',name:'Výchozí upomínky',days_from_due:[-3,0,7,14],is_default:true,archived_at:null}]};
window.auditReminders=reminders;
const payments={payments:['unmatched','ambiguous','matched','split'].map((match_status,i)=>({id:'00000000-0000-4000-8000-'+String(100+i).padStart(12,'0'),external_id:'BANK-'+i,booked_on:'2026-10-20',amount:125000,currency:'CZK',variable_symbol:'2600217',counterparty_name:'Ukázková firma s.r.o.',match_status,source:'bank_import',invoice_id:null,allocations:[]})),open_invoices:${JSON.stringify(invoices.invoices)},can_manage:true,gpc_enabled:true,runtime_mode:'production-database'};
window.auditPayments=payments;
import {invoicePage,invoiceTotals} from '@/../scripts/invoices-design-fixtures.mjs';
const route=location.pathname;
if(route==='/')history.replaceState(null,"","/dashboard");
const invoices=invoicePage(),summary=${JSON.stringify(summary)},report=${JSON.stringify(report)};
function demoOnly(){let n=document.getElementById('sample');if(!n){n=document.createElement('div');n.id='sample';n.role='status';n.style.cssText='position:fixed;inset:auto 12px 12px;max-width:400px;margin:auto;padding:16px;background:#163e30;color:white;border-radius:12px;z-index:9999;font:15px system-ui';n.textContent='Tato akce je v ukázce vypnutá.';document.body.appendChild(n);setTimeout(()=>n.remove(),2400)}}
document.addEventListener('click',e=>{if(e.target.closest?.('input[type=file],a[href^="/api/"],a[href^="https:"]')){e.preventDefault();e.stopPropagation();demoOnly()}},true);
window.fetch=async (input,init)=>{
 const u=new URL(input.url||input,location.origin);
 if((init?.method||input.method||'GET')!=='GET'||u.origin!==location.origin){demoOnly();return Response.json({error:'V náhledu nelze provádět změny.'},{status:403})}
 if(!u.pathname.startsWith('/api/'))return new Response(null,{status:404});
 
let data={};if(u.pathname==='/api/invoices/creation')data={supplier:{...company,address:company.registered_address,bank_accounts:[]},customers:customers.customers,today:new Date().toISOString().slice(0,10),suggested_number:'20260125',draft_scope:'test',can_send:false};else if(u.pathname==='/api/payments/invoice-candidates')data={invoices:invoices.invoices,total:8,page:1,total_pages:1};else if(u.pathname==='/api/settings/reminder-policies')data={policies:reminders.policies};else if(u.pathname==='/api/billing')data={can_manage:true,available:true,vat_payer:true,subscription:{plan:'profi',period:'monthly',status:'active',state:'active',has_card:true,managed_by_stripe:true,billing_exempt:false}};else if(u.pathname==='/api/payments')data=payments;else if(u.pathname==='/api/payments/imports')data={imports:[],can_manage:true};else if(u.pathname==='/api/customers')data=customers;else if(u.pathname==='/api/settings/page-data')data=settings;else if(u.pathname==='/api/dashboard')data=summary;else if(u.pathname==='/api/invoices')data=invoicePage(u);if(u.pathname==='/api/invoices'&&route==='/invoices/archive')data={...invoicePage(),invoices:invoices.invoices.slice(0,3).map((i,n)=>({...i,status:n===2?'cancelled':'paid',paid_amount:n===2?0:i.amount,paid_at:n===2?null:'2026-10-20T10:00:00Z'})),total:3,total_pages:1};else if(u.pathname==='/api/invoices/totals')data=invoiceTotals(u);else if(u.pathname==='/api/reports')data=report;else if(u.pathname==='/api/reminders/page-data')data=reminders;else if(u.pathname.includes('notifications'))data={items:Array.from({length:u.searchParams.get('limit')==='30'?30:5},(_,i)=>({id:'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0'),type:'invoice_overdue',title:'Faktura po splatnosti',message:'Faktura č. 2600217 – Ukázková firma s.r.o. vyžaduje kontrolu.',href:'/invoices/audit',created_at:'2026-10-25T10:00:00Z',read_at:null})),total:45,unread_count:45,through:new Date().toISOString(),has_more:true,next_cursor:'audit-next-page'};else if(u.pathname==='/api/search')data={results:[]};
 if(u.pathname==='/api/customers/search')data={customers:customers.customers};
 if(u.pathname.endsWith('/page-data')&&u.pathname.startsWith('/api/invoices/'))data=detail;
 return Response.json(data);
};
const inv=payments.open_invoices.find(i=>route==='/invoices/'+i.id)??payments.open_invoices[0];
const detail={invoice:inv,payments:[],can_manage:true,reminders:[],suppression:null,events:[]};
let content=(route==='/invoices/detail'||route==='/invoices/audit'||route==='/invoices/'+inv.id)?<InvoiceDetailClient id={inv.id} initialData={{invoice:inv,payments:[],can_manage:true,reminders:[],suppression:null,events:[]}}/>:route==='/invoices/new'?<New/>:route==='/invoices/create'?<Create/>:route==='/invoices/import'?<Import/>:route==='/invoices/payments'?<PaymentsClient initialData={payments}/>:route==='/predplatne'?<SubscriptionClient/>:route==='/invoices/archive'?<InvoiceArchivePage/>:route==='/invoices/payments/archive'?<PaymentsArchiveClient initialData={payments}/>:route==='/notifications'?<NotificationsClient/>:route==='/customers'?<CustomersClient initialData={customers}/>:route==='/settings'?<SettingsClient initialData={settings}/>:route==='/reminders'||route==='/settings/email-template'?<RemindersClient initialData={reminders} view={route.includes('email-template')?'templates':'automation'}/>:route==='/invoices'?<InvoicesClient initialData={${JSON.stringify(invoices)}} initialQuery={${JSON.stringify({ ...initialQuery, pageSize: 10 })}} initialKey="/api/invoices?paged=1&page=1&page_size=10" initialNow="2026-10-25T10:00:00Z"/>:route==='/reports'?<ReportsClient initialData={${JSON.stringify(report)}} initialFrom="2026-01-01" initialTo="2026-10-25" initialGeneratedAt="2026-10-25T12:00:00Z"/>:<DashboardClient initialData={${JSON.stringify(summary)}} initialNow="2026-10-17T08:00:00Z"/>;
createRoot(document.getElementById('root')).render(<WorkspaceDataProvider><ToastProvider><AppShell initialProfile={{role:(new URLSearchParams(location.search).get('role')||'admin'),name:'Anna Nováková',email:'anna@example.invalid',companyName:company.name,vatPayer:true}}>{content}</AppShell></ToastProvider></WorkspaceDataProvider>);
`,
);
const require = createRequire(import.meta.url),
  vr = createRequire(require.resolve("vitest/config"));
const { build } = await import(pathToFileURL(vr.resolve("vite")).href);
await build({
  build: { outDir: out, emptyOutDir: true },
  define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  configFile: false,
  root: dir,
  publicDir: false,
  logLevel: "error",
  server: {
    host: "127.0.0.1",
    port: 4473,
    strictPort: true,
    fs: { allow: [root] },
  },
  esbuild: { jsx: "automatic" },
  css: { postcss: { plugins: [] } },
  resolve: {
    alias: [
      { find: /^next\/link$/, replacement: resolve(dir, "link.tsx") },
      { find: /^next\/image$/, replacement: resolve(dir, "image.tsx") },
      {
        find: /^next\/navigation$/,
        replacement: resolve(dir, "navigation.tsx"),
      },
      { find: "@", replacement: resolve("src") },
    ],
    dedupe: ["react", "react-dom"],
  },
});
for (const file of [
  "brand/splatno-auth-mark.png",
  "brand/splatno-mark.svg",
  "landing/mascot-wave.webp",
  "fonts",
  "payment-brands",
  "favicon.ico",
  "icon.png",
])
  await cp(resolve("public", file), resolve(out, file), { recursive: true });
