// Shared by the browser and API. Identify known containers before CSV guessing.
// A byte-order mark indicates character encoding, not encryption.
export function statementProblem(bytes: Uint8Array): string | null {
  const block = bytes.subarray(0, 4096);
  if (!block.length) return "Výpis je prázdný. Stáhněte ho z banky znovu.";
  const starts = (...signature: number[]) =>
    signature.every((byte, i) => block[i] === byte);
  const utf16 = starts(255, 254) || starts(254, 255);
  const head = new TextDecoder(
    utf16 ? (block[0] === 255 ? "utf-16le" : "utf-16be") : "utf-8",
  )
    .decode(block)
    .trimStart();
  if (
    /^-----BEGIN (?:PGP MESSAGE|PKCS7|CMS|(?:ENCRYPTED |RSA |EC )?PRIVATE KEY)-----|^Salted__|^age-encryption\.org\/v1/.test(
      head,
    )
  )
    return "Chráněný soubor nelze načíst. V bance zvolte export GPC nebo CSV bez šifrování. Heslo ani klíč neposílejte.";
  if (head.startsWith("%PDF-"))
    return "PDF je určené ke čtení. V bance stáhněte transakce jako GPC nebo CSV.";
  if (
    starts(80, 75, 3, 4) ||
    starts(80, 75, 5, 6) ||
    starts(80, 75, 7, 8) ||
    starts(31, 139) ||
    starts(55, 122, 188, 175, 39, 28) ||
    head.startsWith("Rar!")
  )
    return "Soubor je archiv nebo sešit. Rozbalte ho u sebe nebo v bance stáhněte přímo GPC či CSV. Heslo neposílejte.";
  if (starts(208, 207, 17, 224, 161, 177, 26, 225))
    return "Tento typ sešitu nelze načíst. Stáhněte CSV přímo z banky, aby zůstala zachována ID plateb.";
  if (/^(?:<!doctype\s+html|<html\b)/i.test(head))
    return "Soubor obsahuje webovou stránku. V bankovnictví vyberte export pohybů do GPC nebo CSV.";
  if (!utf16 && block.includes(0))
    return "Binární soubor nelze načíst. Zvolte textový export GPC nebo CSV. Heslo neposílejte.";
  return null;
}
