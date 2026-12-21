import { SaxesParser } from "saxes";
import type { PohodaResponse, PohodaResponseState } from "./pohoda-response";

// Spárování exportu vydaných faktur (pohoda-xml.ts) s odpovědí POHODY
// (pohoda-response.ts): co se opravdu zaúčtovalo a co zůstalo bez výsledku.
//
// Stejně jako u odpovědi platí: chybějící výsledek NENÍ úspěch. Doklad, ke
// kterému POHODA nic neřekla, dostane stav "missing"; id v odpovědi, které
// v exportu není, se vrátí v `unexpectedIds`. Nic se nezahazuje a nic se
// neukládá — rozhodnutí, co s tím, zůstává na volajícím.

export type PohodaExportedItem = { id: string; number: string };
export type PohodaExportedPack = { id: string; items: PohodaExportedItem[] };
export type PohodaReconciledItem = {
  id: string;
  number: string;
  state: PohodaResponseState | "missing";
  note: string;
};
export type PohodaReconciliation = {
  items: PohodaReconciledItem[];
  unexpectedIds: string[];
};

const NS = {
  dat: "http://www.stormware.cz/schema/version_2/data.xsd",
  inv: "http://www.stormware.cz/schema/version_2/invoice.xsd",
  typ: "http://www.stormware.cz/schema/version_2/type.xsd",
};

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_TAGS = 100_000;
const MAX_DEPTH = 64;

/** Deklarované kódování exportu; POHODA čte Windows-1250, ukázky i UTF-8. */
function decode(bytes: Uint8Array) {
  const head = new TextDecoder("ascii").decode(bytes.subarray(0, 256));
  const declared = /<\?xml[^>]*?encoding\s*=\s*["']([\w-]+)["']/i
    .exec(head)?.[1]
    ?.toLowerCase();
  const label = declared ?? "utf-8";
  if (!["utf-8", "utf8", "windows-1250", "cp1250", "win-1250"].includes(label))
    throw Error(`Nepodporované kódování exportu POHODA: ${label}.`);
  const decoder = new TextDecoder(
    label.includes("1250") ? "windows-1250" : "utf-8",
    { fatal: true },
  );
  try {
    return decoder.decode(bytes).replace(/^﻿/, "");
  } catch {
    throw Error("Export POHODA není v deklarovaném kódování.");
  }
}

/**
 * Dávka a doklady z vlastního exportního XML: jen id dávky a dvojice
 * (id položky, číslo faktury) z přímé cesty
 * dataPack / dataPackItem / invoice / invoiceHeader / number / numberRequested.
 * Hlubší ani jinak umístěné elementy se nečtou.
 */
export function parsePohodaExport(bytes: Uint8Array): PohodaExportedPack {
  if (!bytes.length || bytes.length > MAX_BYTES)
    throw Error("Export POHODA musí mít 1 B až 5 MB.");
  const xml = decode(bytes);
  if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(xml))
    throw Error("XML s DTD nebo externími entitami není povoleno.");

  const parser = new SaxesParser({ xmlns: true });
  let depth = 0,
    tags = 0,
    rootSeen = false;
  let packId = "";
  // Cesta k numberRequested se hlídá po úrovních, aby se nepřečetlo číslo
  // z jiného místa dokumentu (např. z odkazu na jiný doklad).
  let open: { id: string; number?: string } | undefined;
  let inInvoice = false,
    inHeader = false,
    inNumber = false;
  let text: string | undefined;
  const items: PohodaExportedItem[] = [];
  const ids = new Set<string>();
  const numbers = new Set<string>();

  const attribute = (
    tag: {
      attributes: Record<string, { local: string; uri: string; value: string }>;
    },
    name: string,
  ) =>
    Object.values(tag.attributes).find(
      (a) => a.local === name && (a.uri === "" || a.uri === NS.dat),
    )?.value;

  parser.on("doctype", () => {
    throw Error("DTD v exportu POHODA není povoleno.");
  });
  parser.on("error", (error) => {
    throw error;
  });

  parser.on("opentag", (tag) => {
    if ((tags += 1) > MAX_TAGS) throw Error("Export POHODA je příliš rozsáhlý.");
    if (depth >= MAX_DEPTH) throw Error("Export POHODA je příliš zanořený.");
    if (text !== undefined)
      throw Error("Číslo faktury v exportu POHODA má další zanoření.");
    depth += 1;
    if (depth === 1) {
      if (rootSeen) throw Error("Více XML dokumentů v exportu POHODA.");
      rootSeen = true;
      if (tag.uri !== NS.dat || tag.local !== "dataPack")
        throw Error(
          "Soubor není export POHODA (chybí dataPack ze schématu version_2).",
        );
      packId = attribute(tag, "id")?.trim() ?? "";
      if (!packId) throw Error("Export POHODA nemá identifikátor dávky.");
      return;
    }
    if (depth === 2) {
      if (tag.uri !== NS.dat || tag.local !== "dataPackItem") return;
      open = { id: attribute(tag, "id")?.trim() ?? "" };
      if (!open.id)
        throw Error("Položka exportu POHODA nemá id, nelze ji spárovat.");
      return;
    }
    if (!open) return;
    if (depth === 3) inInvoice = tag.uri === NS.inv && tag.local === "invoice";
    else if (depth === 4 && inInvoice)
      inHeader = tag.uri === NS.inv && tag.local === "invoiceHeader";
    else if (depth === 5 && inHeader)
      inNumber = tag.uri === NS.inv && tag.local === "number";
    else if (
      depth === 6 &&
      inNumber &&
      tag.uri === NS.typ &&
      tag.local === "numberRequested"
    )
      text = "";
  });

  const append = (chunk: string) => {
    if (text !== undefined) text += chunk;
  };
  parser.on("text", append);
  parser.on("cdata", append);

  parser.on("closetag", () => {
    if (text !== undefined && depth === 6 && open) {
      if (open.number !== undefined)
        throw Error(`Doklad ${open.id} má v exportu POHODA více čísel faktury.`);
      open.number = text.trim();
      text = undefined;
    } else if (depth === 5) inNumber = false;
    else if (depth === 4) inHeader = false;
    else if (depth === 3) inInvoice = false;
    else if (depth === 2 && open) {
      if (!open.number)
        throw Error(`Doklad ${open.id} nemá v exportu POHODA číslo faktury.`);
      if (ids.has(open.id))
        throw Error(`Export POHODA obsahuje id ${open.id} vícekrát.`);
      if (numbers.has(open.number))
        throw Error(
          `Export POHODA obsahuje fakturu ${open.number} vícekrát, nelze ji spárovat.`,
        );
      ids.add(open.id);
      numbers.add(open.number);
      items.push({ id: open.id, number: open.number });
      open = undefined;
    }
    depth -= 1;
  });

  parser.write(xml).close();
  if (!rootSeen) throw Error("Export POHODA je prázdný.");
  return { id: packId, items };
}

/**
 * Spáruje doklady exportu s položkami odpovědi. Primárně podle id položky,
 * pro starší exporty (id = číslo faktury) i podle čísla faktury. Doklad bez
 * výsledku dostane "missing", přebývající id odpovědi se vrátí zvlášť.
 */
export function reconcilePohoda(
  exported: PohodaExportedPack,
  receipt: PohodaResponse,
): PohodaReconciliation {
  if (exported.id !== receipt.id)
    throw Error(
      `Odpověď POHODA patří k jiné dávce ("${receipt.id}" místo "${exported.id}").`,
    );

  const byId = new Map(receipt.items.map((item) => [item.id, item]));
  // Číslo faktury smí posloužit jako klíč, jen když si nekoliduje s id jiného
  // dokladu — jinak by se výsledek mohl přiřadit nesprávné faktuře.
  const exportIds = new Set(exported.items.map((item) => item.id));
  const used = new Set<string>();
  const items = exported.items.map((item): PohodaReconciledItem => {
    let match = byId.get(item.id);
    if (!match && !exportIds.has(item.number)) {
      const legacy = byId.get(item.number);
      if (legacy) {
        if (used.has(legacy.id))
          throw Error(
            `Odpověď POHODA přiřazuje id ${legacy.id} k více dokladům exportu.`,
          );
        match = legacy;
      }
    }
    if (match) used.add(match.id);
    return {
      id: item.id,
      number: item.number,
      state: match?.state ?? "missing",
      note: match?.note ?? "",
    };
  });

  return {
    items,
    unexpectedIds: receipt.items
      .filter((item) => !used.has(item.id))
      .map((item) => item.id),
  };
}
