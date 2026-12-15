import { splitCsvRow, MAX_GPC_IMPORT_ROWS } from "../payment-import";

export const columns = {
  id: "ID transakce",
  date: "Datum zaúčtování",
  amount: "Částka",
  currency: "Měna",
  vs: "Variabilní symbol",
  name: "Protistrana",
  account: "Účet protistrany",
  note: "Poznámka",
  direction: "Směr platby",
};
export type Key = keyof typeof columns;
export const keys = Object.keys(columns) as Key[];
export const required: Key[] = ["id", "date", "amount", "currency"];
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
    if (key === "direction" && hits.length > 1)
      throw Error("Soubor obsahuje více sloupců směru platby.");
    if (hits.length === 1) map[key] = hits[0];
  }
  return { headers, delimiter, rows, map, encoding };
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
    source.map.direction !== undefined &&
    map.direction !== source.map.direction
  )
    throw Error("Zkontrolujte přiřazení směru platby.");
  const quote = (s: string) => '"' + s.replaceAll('"', '""') + '"';
  const output = keys.filter((k) => k !== "direction");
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
    const amount = value("amount").replace(/\s/g, "");
    if (!/^[+-]?\d[\d.,]*$/.test(amount)) throw problem("nečitelná částka.");
    let debit = false;
    if (map.direction !== undefined) {
      const d = normalize(value("direction"));
      debit = ["debet", "debit", "d", "dbit", "odchozi", "vydej"].includes(d);
      if (
        !debit &&
        (!["kredit", "credit", "c", "crdt", "prichozi", "prijem"].includes(d) ||
          amount.startsWith("-"))
      )
        throw problem("nejasný směr platby.");
    }
    return output
      .map((k) =>
        quote(
          k === "amount" && debit
            ? "-" + amount.replace(/^[+-]/, "")
            : value(k),
        ),
      )
      .join(";");
  });
  return [output.map((k) => columns[k]).join(";"), ...rows].join("\n");
}
