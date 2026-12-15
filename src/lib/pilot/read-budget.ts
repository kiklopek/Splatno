import type { RequestIdentity } from "@/lib/auth";

export async function readBudget(identity: RequestIdentity, month: string) {
  const { data, error } = await identity.service
    .from("pilot_budget_revisions")
    .select("revision,budget_czk")
    .eq("organization_id", identity.membership.organization_id)
    .eq("month_start", month + "-01")
    .order("revision", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return null;
  return { revision: data?.revision ?? 0, budget: data?.budget_czk ?? null };
}
