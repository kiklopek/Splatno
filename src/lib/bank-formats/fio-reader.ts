import "server-only";
import { createHash } from "node:crypto";
import { get } from "node:https";
import { canonicalAccount } from "../bank-accounts";
import { isRealPaymentDate } from "../payment-import";
import { isIsoCurrency } from "../money";
import { validateFioPeriod } from "./fio-period";

type Period = { account: string; currency: string; from: string; to: string };
type Reservation = (tokenHash: string, seconds: number) => Promise<boolean>;
const maxBytes = 5 * 1024 * 1024;

// Fio embeds the token in the URL. No redirects, retries, URL logs or fetch cache.
function download(path: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const req = get(
      {
        hostname: "fioapi.fio.cz",
        path,
        agent: false,
        signal: AbortSignal.timeout(15000),
      },
      (res) => {
        res.on("error", reject);
        if (
          res.statusCode !== 200 ||
          Number(res.headers["content-length"]) > maxBytes
        ) {
          res.destroy();
          reject(Error());
          return;
        }
        const chunks: Buffer[] = [];
        let length = 0;
        res.on("data", (chunk: Buffer) => {
          length += chunk.length;
          if (length > maxBytes) {
            res.destroy();
            reject(Error());
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () =>
          res.complete && length > 0
            ? resolve(Buffer.concat(chunks))
            : reject(Error()),
        );
      },
    );
    req.on("error", reject);
  });
}

// Callers must reserve the token atomically across workers before each request.
// Only the caller's trusted server configuration may supply account and token.
export async function readFioPeriod(
  period: Period,
  token: string,
  reserve: Reservation,
) {
  const { account, currency, from, to } = period;
  const iban = canonicalAccount(account);
  if (
    !iban ||
    !/^CZ\d{2}2010/.test(iban) ||
    !isIsoCurrency(currency) ||
    !isRealPaymentDate(from) ||
    !isRealPaymentDate(to) ||
    from > to ||
    Date.parse(to) - Date.parse(from) > 30 * 86400000 ||
    !/^[a-zA-Z0-9_-]{16,128}$/.test(token)
  )
    throw Error("Neplatné nastavení účtu nebo období Fio.");
  const key = createHash("sha256").update(token).digest("hex");
  if ((await reserve(key, 31)) !== true)
    throw Error("Další výpis Fio lze načíst až po uplynutí intervalu.");
  try {
    const bytes = await download(
      "/v1/rest/periods/" + token + "/" + from + "/" + to + "/transactions.csv",
    );
    validateFioPeriod(bytes, period);
    return bytes;
  } catch {
    throw Error("Výpis Fio nelze bezpečně načíst nebo ověřit.");
  }
}
