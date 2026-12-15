export type Followup = {
  kind: string;
  revision: number;
  follow_on: string | null;
  note: string;
  created_at: string;
};
export function followupLabel(entry: Followup | undefined, day: string) {
  if (!entry || !entry.follow_on || entry.kind === "resolved") return null;
  if (entry.kind === "promise")
    return entry.follow_on < day
      ? "Slib po termínu"
      : entry.follow_on === day
        ? "Slíbeno na dnes"
        : "Slíbená úhrada";
  return entry.follow_on <= day ? "Prověřit spor" : "Otevřený spor";
}
