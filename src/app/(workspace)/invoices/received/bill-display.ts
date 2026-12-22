export const money = (minor: number, currency: string) =>
  (minor / 100).toLocaleString("cs-CZ", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }) +
  " " +
  currency;
export const date = (day: string) => day.split("-").reverse().join(". ");
export const endpoint = "/api/pilot/finance";
export const base = (org: string) => endpoint + "?org=" + encodeURIComponent(org);
