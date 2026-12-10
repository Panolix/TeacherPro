#!/usr/bin/env node

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const sourcePath = join(root, "scripts/method-bank-source.json");
const source = JSON.parse(readFileSync(sourcePath, "utf8").replace(/^\uFEFF/, ""));

if (!source || !Array.isArray(source.entries)) {
  throw new Error("method-bank-source.json must contain an entries array");
}

const validTypes = new Set(["phase", "socialForm", "method"]);
const ids = new Set();

for (const entry of source.entries) {
  if (!entry.id || typeof entry.id !== "string") {
    throw new Error("Every entry needs a string id");
  }
  if (ids.has(entry.id)) {
    throw new Error(`Duplicate id: ${entry.id}`);
  }
  ids.add(entry.id);

  if (!validTypes.has(entry.type)) {
    throw new Error(`Invalid type for ${entry.id}: ${entry.type}`);
  }

  for (const locale of ["de", "en"]) {
    const text = entry[locale];
    if (!text) {
      throw new Error(`Missing locale ${locale} for ${entry.id}`);
    }
    for (const field of ["title", "summary", "description"]) {
      if (typeof text[field] !== "string" || !text[field].trim()) {
        throw new Error(`Missing ${locale}.${field} for ${entry.id}`);
      }
    }
    if (typeof entry.duration?.[locale] !== "string" || !entry.duration[locale].trim()) {
      throw new Error(`Missing ${locale}.duration for ${entry.id}`);
    }
  }
}

const toPublicEntry = (entry, locale) => ({
  id: entry.id,
  type: entry.type,
  title: entry[locale].title,
  summary: entry[locale].summary,
  description: entry[locale].description,
  duration: entry.duration[locale],
});

const writeLocale = (locale, filename) => {
  const publicEntries = source.entries.map((entry) => toPublicEntry(entry, locale));
  writeFileSync(
    join(root, "public", filename),
    `${JSON.stringify(publicEntries, null, 2)}\n`,
    "utf8",
  );

  const counts = publicEntries.reduce((accumulator, entry) => {
    accumulator[entry.type] = (accumulator[entry.type] || 0) + 1;
    return accumulator;
  }, {});
  console.log(`${filename}: ${publicEntries.length} entries`, counts);
};

writeLocale("de", "method-bank.de.json");
writeLocale("en", "method-bank.json");

console.log("Method bank generated from scripts/method-bank-source.json");
