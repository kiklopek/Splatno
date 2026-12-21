import {
  parseBankAmount,
  splitCsvRow,
  MAX_GPC_IMPORT_ROWS,
} from "../payment-import";

export const columns = {
  id: "ID transakce",
  date: "Datum zaúčtování",
  amount: "Částka",
  credit: "Příjem",
  debit: "Výdaj",
  currency: "Měna",
  vs: "Variabilní symbol",
  name: "Protistrana",
  account: "Účet protistrany",
  bankCode: "Kód banky",
  note: "Poznámka",
  direction: "Směr platby",
};
export type Key = keyof typeof columns;
export const keys = Object.keys(columns) as Key[];
export function requiredFields(split: boolean): Key[] {
  return split
    ? ["id", "date", "credit", "debit", "currency"]
    : ["id", "date", "amount", "currency"];
}
export type Mapping = Partial<Record<Key, number>>;
const aliases: Record<Key, string[]> = {
  id: [
    "id",
    "id pohybu",
    "číslo transakce",
    "identifikátor transakce",
    "transaction id",
    "external id",
    "reference banky",
  ],
  date: [
    "datum",
    "date",
    "booked on",
    "booking date",
    "datum provedení",
    "datum účtování",
  ],
  credit: [
    "příjmy",
    "kredit",
    "kreditní částka",
    "příchozí částka",
    "credit",
    "credit amount",
    "money in",
  ],
  debit: [
    "výdaje",
    "debet",
    "debetní částka",
    "odchozí částka",
    "debit",
    "debit amount",
    "money out",
  ],
  amount: ["amount", "objem", "částka transakce", "částka v měně účtu"],
  currency: ["currency", "měna účtu", "měna transakce"],
  vs: ["vs", "variable symbol"],
  name: ["název protiúčtu", "název protistrany", "counterparty name"],
  account: [
    "číslo protiúčtu",
    "protiúčet",
    "counterparty account",
    "iban protistrany",
  ],
  // Fio a další banky dávají kód banky protiúčtu do samostatného sloupce.
  bankCode: ["kód banky protiúčtu", "bank code"],
  note: ["zpráva pro příjemce", "zpráva", "message", "note"],
  direction: [
    "směr",
    "direction",
    "credit debit",
    "debit credit",
    "c d",
    "d c",
    "credit debit indicator",
  ],
};
const normalize = (x: string) =>
  x
    .normalize("NFD")
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
export function decodeStatement(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > 5 * 1024 * 1024)
    throw Error("Zvolte neprázdný soubor do 5 MB.");
  if (
    (bytes[0] === 0x50 && bytes[1] === 0x4b) ||
    (bytes[0] === 0xd0 && bytes[1] === 0xcf) ||
    (bytes[0] === 37 && bytes[1] === 80)
  )
    throw Error(
      "Archiv, PDF ani sešit nelze načíst. Exportujte přímo z banky nešifrovaný CSV nebo GPC.",
    );
  const bom =
    bytes[0] === 255 && bytes[1] === 254
      ? "utf-16le"
      : bytes[0] === 254 && bytes[1] === 255
        ? "utf-16be"
        : null;
  let text: string,
    encoding = bom ?? "utf-8";
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    if (bom) throw Error("Poškozené kódování UTF-16.");
    encoding = "windows-1250";
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  }
  if (/[\u0000\uFFFD]/.test(text))
    throw Error("Nečitelné kódování. Zvolte export UTF-8.");
  return { text, encoding };
}
export function csvSource(bytes: Uint8Array, headerLine = 1) {
  const { text, encoding } = decodeStatement(bytes);
  if (!Number.isInteger(headerLine) || headerLine < 1 || headerLine > 50)
    throw Error("Vyberte řádek hlavičky od 1 do 50.");
  const lines = text.split(/\r\n|\n|\r/).slice(headerLine - 1);
  const header = lines.shift() ?? "";
  const delimiter = [";", ",", "\t", "|"].sort(
    (a, b) => header.split(b).length - header.split(a).length,
  )[0];
  const headers = splitCsvRow(header, delimiter);
  const rows = lines.filter((x) => x.trim());
  if (
    headers.length < 4 ||
    headers.length > 100 ||
    headers.some((x) => x.length > 180) ||
    !rows.length
  )
    throw Error(
      "Zkontrolujte řádek hlavičky. Potřebujeme alespoň čtyři sloupce a jeden pohyb.",
    );
  if (rows.length > MAX_GPC_IMPORT_ROWS)
    throw Error("Rozdělte výpis na soubory do 10 000 pohybů.");
  const map: Mapping = {};
  for (const key of keys) {
    const names = [columns[key], ...aliases[key]].map(normalize);
    const hits = headers.flatMap((h, i) =>
      names.includes(normalize(h)) ? [i] : [],
    );
    if (["direction", "debit", "credit"].includes(key) && hits.length > 1)
      throw Error("Soubor obsahuje více sloupců směru platby.");
    if (hits.length === 1) map[key] = hits[0];
  }
  const split = map.credit !== undefined || map.debit !== undefined;
  if (split) delete map.amount;
  return { headers, delimiter, rows, map, encoding, split };
}
export function mappedCsv(bytes: Uint8Array, headerLine: number, map: Mapping) {
  const source = csvSource(bytes, headerLine);
  if (
    !map ||
    typeof map !== "object" ||
    Array.isArray(map) ||
    Object.keys(map).some((k) => !keys.includes(k as Key))
  )
    throw Error("Neplatné nastavení CSV.");
  const split = map.credit !== undefined || map.debit !== undefined;
  if (split && map.amount !== undefined)
    throw Error("Vyberte buď společnou částku, nebo příjem a výdaj zvlášť.");
  const required = requiredFields(split);
  const used = Object.values(map);
  if (
    used.some(
      (i) => !Number.isInteger(i) || i < 0 || i >= source.headers.length,
    ) ||
    new Set(used).size !== used.length ||
    required.some((k) => map[k] === undefined)
  )
    throw Error("Přiřaďte každému povinnému poli jiný sloupec.");
  if (
    (["direction", "credit", "debit"] as const).some(
      (k) => source.map[k] !== undefined && map[k] !== source.map[k],
    )
  )
    throw Error("Zkontrolujte přiřazení směru platby.");
  const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"';
  const output = keys.filter(
    (k) =>
      k !== "direction" && k !== "credit" && k !== "debit" && k !== "bankCode",
  );
  const seen = new Set<string>();
  const rows = source.rows.map((line, i) => {
    const values = splitCsvRow(line, source.delimiter);
    const value = (key: Key) => values[map[key] ?? -1]?.trim() ?? "";
    const problem = (message: string) =>
      Error("Pohyb " + (i + 1) + " – " + message);
    if (values.length !== source.headers.length)
      throw problem("nesouhlasí počet sloupců.");
    if (!value("id") || seen.has(value("id")))
      throw problem("chybějící nebo duplicitní ID.");
    seen.add(value("id"));
    function readAmount(raw: string) {
      const n = parseBankAmount(raw);
      // The shared statement parser reports ambiguous signed amounts on
      // their individual rows. Never coerce one side of a split into zero.
      if (!split && /^[+-]?\d[\d.,]*$/.test(raw) && Number.isNaN(n)) return n;
      // Never strip arbitrary characters or round fractional cents. A single
      // thousands separator such as 1,000 remains ambiguous without a locale.
      if (
        !/^[+-]?(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d{1,2})?$|^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$|^[+-]?\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(
          raw,
        )
      )
        throw problem("nečitelná nebo nejednoznačná částka.");
      if (!Number.isFinite(n) || Math.abs(n) > 999_999_999_999.99)
        throw problem("neplatná nebo nejednoznačná částka.");
      return n;
    }
    let amount = value("amount");
    if (split) {
      const credit = value("credit"),
        debit = value("debit");
      const incoming = credit ? readAmount(credit) : 0;
      const outgoing = debit ? readAmount(debit) : 0;
      if (
        (!credit && !debit) ||
        (incoming !== 0 && outgoing !== 0) ||
        incoming < 0
      )
        throw problem(
          "zkontrolujte příjem a výdaj. Částka smí být jen v jednom sloupci.",
        );
      amount =
        outgoing !== 0 ? "-" + debit.replace(/^[+-]/, "") : credit || "0";
    }
    const n = readAmount(amount);
    if (map.direction !== undefined) {
      const raw = value("direction");
      const d = normalize(raw);
      const debit = [
        "debet",
        "debit",
        "d",
        "dbit",
        "odchozi",
        "vydej",
      ].includes(d);
      const credit = [
        "kredit",
        "credit",
        "c",
        "crdt",
        "prichozi",
        "prijem",
      ].includes(d);
      if (
        !/^\p{L}+$/u.test(raw) ||
        (!debit && !credit) ||
        (credit && n < 0) ||
        (debit && n > 0 && (split || amount.startsWith("+")))
      )
        throw problem("nejasný směr platby.");
      if (debit) amount = "-" + amount.replace(/^[+-]/, "");
    }
    // Číslo protiúčtu bez kódu banky doplní sloupec kódu banky (Fio).
    const bank = value("bankCode");
    const account =
      bank && /^\d{4}$/.test(bank) && /^(?:\d{1,6}-)?\d{1,10}$/.test(value("account"))
        ? value("account") + "/" + bank
        : value("account");
    return output
      .map((k) =>
        quote(k === "amount" ? amount : k === "account" ? account : value(k)),
      )
      .join(";");
  });
  return [output.map((k) => columns[k]).join(";"), ...rows].join("\n");
}
