import { SaxesParser } from "saxes";

// Čtení odpovědi programu POHODA (Stormware) na import XML, podle schématu
// version_2 (response.xsd). Doplněk k exportu v pohoda-xml.ts.
//
// Záměrně běží i v prohlížeči: žádné `node:*` moduly, vstup jsou bajty souboru,
// které uživatel dostal z POHODY zpět.
//
// Pravidlo celého souboru: chybějící výsledek NENÍ úspěch. Když u dokladu není
// stav, nebo si atribut a element odporují, parser vyhodí chybu. Nikdy se
// nedoplňuje "ok", protože na druhé straně je zaúčtovaná faktura.

export const POHODA_RESPONSE_NAMESPACE =
  "http://www.stormware.cz/schema/version_2/response.xsd";

export type PohodaResponseState = "ok" | "warning" | "error";
export type PohodaResponseItem = {
  id: string;
  state: PohodaResponseState;
  note: string;
};
export type PohodaResponse = {
  ico?: string;
  id: string;
  state: PohodaResponseState;
  items: PohodaResponseItem[];
  note?: string;
};

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_TAGS = 100_000;
const MAX_DEPTH = 64;
const STATES: readonly string[] = ["ok", "warning", "error"];

/** Stav z atributu nebo z přímého elementu; obojí najednou se musí shodovat. */
function reconcile(
  where: string,
  attribute: string | undefined,
  element: string | undefined,
) {
  const values = [attribute, element].filter(
    (value): value is string => value !== undefined,
  );
  for (const value of values) {
    if (!STATES.includes(value))
      throw Error(`${where}: neznámý stav "${value}" v odpovědi POHODA.`);
  }
  if (values.length === 2 && values[0] !== values[1]) {
    throw Error(
      `${where}: atribut state a element state si odporují ("${values[0]}" vs "${values[1]}").`,
    );
  }
  if (!values.length) throw Error(`${where}: odpověď POHODA neobsahuje stav.`);
  return values[0] as PohodaResponseState;
}

/** Deklarované kódování; POHODA posílá Windows-1250, ukázky i UTF-8. */
function decode(bytes: Uint8Array) {
  const head = new TextDecoder("ascii").decode(bytes.subarray(0, 256));
  const declared = /<\?xml[^>]*?encoding\s*=\s*["']([\w-]+)["']/i
    .exec(head)?.[1]
    ?.toLowerCase();
  const label = declared ?? "utf-8";
  if (
    !["utf-8", "utf8", "windows-1250", "cp1250", "win-1250"].includes(label)
  ) {
    throw Error(`Nepodporované kódování odpovědi POHODA: ${label}.`);
  }
  const decoder = new TextDecoder(
    label.includes("1250") ? "windows-1250" : "utf-8",
    { fatal: true },
  );
  try {
    return decoder.decode(bytes).replace(/^﻿/, "");
  } catch {
    throw Error("Odpověď POHODA není v deklarovaném kódování.");
  }
}

/**
 * Výsledek importu z odpovědi POHODA. Bere jen hlavičku responsePack a její
 * přímé položky responsePackItem; co je uvnitř položek (vrácené doklady) se
 * nečte, od toho je vlastní import.
 */
export function parsePohodaResponse(bytes: Uint8Array): PohodaResponse {
  if (!bytes.length || bytes.length > MAX_BYTES)
    throw Error("Odpověď POHODA musí mít 1 B až 5 MB.");
  const xml = decode(bytes);
  if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(xml))
    throw Error("XML s DTD nebo externími entitami není povoleno.");

  const parser = new SaxesParser({ xmlns: true });
  let depth = 0,
    tags = 0,
    rootSeen = false;
  let packNote: string | undefined;
  let companyIco: string | undefined;
  let packId = "",
    packStateAttribute: string | undefined,
    packStateElement: string | undefined;
  type Open = {
    id: string;
    stateAttribute?: string;
    stateElement?: string;
    noteAttribute?: string;
    noteElement?: string;
  };
  let open: Open | undefined;
  let text: { name: string; value: string } | undefined;
  const items: PohodaResponseItem[] = [];
  const ids = new Set<string>();

  const attribute = (
    tag: {
      attributes: Record<string, { local: string; uri: string; value: string }>;
    },
    name: string,
  ) =>
    Object.values(tag.attributes).find(
      (a) =>
        a.local === name &&
        (a.uri === "" || a.uri === POHODA_RESPONSE_NAMESPACE),
    )?.value;

  parser.on("doctype", () => {
    throw Error("DTD v odpovědi POHODA není povoleno.");
  });
  parser.on("error", (error) => {
    throw error;
  });

  parser.on("opentag", (tag) => {
    if ((tags += 1) > MAX_TAGS)
      throw Error("Odpověď POHODA je příliš rozsáhlá.");
    if (depth >= MAX_DEPTH) throw Error("Odpověď POHODA je příliš zanořená.");
    if (text)
      throw Error(`Element ${text.name} v odpovědi POHODA má další zanoření.`);
    depth += 1;
    const own = tag.uri === POHODA_RESPONSE_NAMESPACE;
    if (depth === 1) {
      if (rootSeen) throw Error("Více XML dokumentů v odpovědi POHODA.");
      rootSeen = true;
      if (!own || tag.local !== "responsePack")
        throw Error(
          "Soubor není odpověď POHODA (chybí responsePack ze schématu version_2).",
        );
      const version = attribute(tag, "version");
      if (version !== "2.0")
        throw Error(
          `Nepodporovaná verze odpovědi POHODA: ${version ?? "chybí"}.`,
        );
      packId = attribute(tag, "id")?.trim() ?? "";
      if (!packId) throw Error("Odpověď POHODA nemá identifikátor dávky.");
      companyIco = attribute(tag, "ico")?.trim();
      packNote = attribute(tag, "note")?.trim() || undefined;
      packStateAttribute = attribute(tag, "state");
      return;
    }
    if (depth === 2 && own && tag.local === "responsePackItem") {
      open = {
        id: attribute(tag, "id")?.trim() ?? "",
        stateAttribute: attribute(tag, "state"),
        noteAttribute: attribute(tag, "note"),
      };
      return;
    }
    // Přímý element state/note hlavičky nebo položky; hlubší obsah se ignoruje.
    if (own && (tag.local === "state" || tag.local === "note")) {
      if (depth === 2 || (depth === 3 && open))
        text = { name: tag.local, value: "" };
    }
  });

  const append = (chunk: string) => {
    if (text) text.value += chunk;
  };
  parser.on("text", append);
  parser.on("cdata", append);

  parser.on("closetag", () => {
    if (text) {
      const value = text.value.trim();
      if (depth === 2) {
        if (text.name === "state") {
          if (packStateElement !== undefined)
            throw Error("Více stavů dávky POHODA.");
          packStateElement = value;
        }
      } else if (open) {
        if (text.name === "state") {
          if (open.stateElement !== undefined)
            throw Error("Více stavů položky POHODA.");
          open.stateElement = value;
        } else open.noteElement = value;
      }
      text = undefined;
    } else if (depth === 2 && open) {
      const where = open.id ? `Doklad ${open.id}` : "Doklad bez id";
      if (!open.id)
        throw Error(
          "Položka odpovědi POHODA nemá id, nelze ji přiřadit k dokladu.",
        );
      if (ids.has(open.id))
        throw Error(`Odpověď POHODA obsahuje id ${open.id} vícekrát.`);
      ids.add(open.id);
      const notes = [open.noteAttribute, open.noteElement]
        .filter((n): n is string => n !== undefined)
        .map((n) => n.trim());
      if (notes.length === 2 && notes[0] !== notes[1])
        throw Error(`${where}: atribut note a element note si odporují.`);
      items.push({
        id: open.id,
        state: reconcile(where, open.stateAttribute, open.stateElement),
        note: notes[0] ?? "",
      });
      open = undefined;
    }
    depth -= 1;
  });

  parser.write(xml).close();
  if (!rootSeen) throw Error("Odpověď POHODA je prázdná.");
  return {
    id: packId,
    ...(companyIco ? { ico: companyIco } : {}),
    state: reconcile("Hlavička odpovědi", packStateAttribute, packStateElement),
    items,
    ...(packNote ? { note: packNote } : {}),
  };
}
