#!/usr/bin/env node
/**
 * Guards the Tauri filesystem capability against regressions:
 * every fs plugin command used by the frontend must be granted explicitly
 * (fs:default only covers app-specific directories), and convertFileSrc must
 * not be used while the asset protocol is disabled.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const REQUIRED_PERMISSIONS = {
  readFile: "fs:allow-read-file",
  readTextFile: "fs:allow-read-text-file",
  writeFile: "fs:allow-write-file",
  writeTextFile: "fs:allow-write-text-file",
  exists: "fs:allow-exists",
  readDir: "fs:allow-read-dir",
  mkdir: "fs:allow-mkdir",
  remove: "fs:allow-remove",
  rename: "fs:allow-rename",
  copyFile: "fs:allow-copy-file",
  stat: "fs:allow-stat",
  lstat: "fs:allow-lstat",
  fstat: "fs:allow-fstat",
};

const files = [];
(function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(path);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      files.push(path);
    }
  }
})("src");

const usedCommands = new Set();
let usesConvertFileSrc = false;

const addImportedNames = (listText) => {
  for (const raw of listText.split(",")) {
    const name = raw.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0].trim();
    if (REQUIRED_PERMISSIONS[name]) {
      usedCommands.add(name);
    }
  }
};

const addNamespaceUsages = (text, namespaceName) => {
  const usagePattern = new RegExp(`\\b${namespaceName}\\.([A-Za-z0-9_]+)\\s*\\(`, "g");
  for (const match of text.matchAll(usagePattern)) {
    if (REQUIRED_PERMISSIONS[match[1]]) {
      usedCommands.add(match[1]);
    }
  }
};

for (const file of files) {
  const text = readFileSync(file, "utf8");
  if (/\bconvertFileSrc\s*\(/.test(text)) {
    usesConvertFileSrc = true;
  }

  // Static named imports: import { readFile, writeFile as write } from "...plugin-fs"
  const importPattern = /import\s*\{([^}]+)\}\s*from\s*["']@tauri-apps\/plugin-fs["']/g;
  for (const match of text.matchAll(importPattern)) {
    addImportedNames(match[1]);
  }

  // Static namespace import: import * as fs from "...plugin-fs"
  const namespacePattern = /import\s+\*\s+as\s+(\w+)\s+from\s*["']@tauri-apps\/plugin-fs["']/g;
  for (const match of text.matchAll(namespacePattern)) {
    addNamespaceUsages(text, match[1]);
  }

  // Dynamic import namespace: const fs = await import("...plugin-fs")
  const dynamicNamespacePattern =
    /(?:const|let|var)\s+(\w+)\s*=\s*await\s+import\(\s*["']@tauri-apps\/plugin-fs["']\s*\)/g;
  for (const match of text.matchAll(dynamicNamespacePattern)) {
    addNamespaceUsages(text, match[1]);
  }

  // Dynamic destructured import: const { remove } = await import("...plugin-fs")
  const dynamicDestructurePattern =
    /(?:const|let|var)\s*\{([^}]+)\}\s*=\s*await\s+import\(\s*["']@tauri-apps\/plugin-fs["']\s*\)/g;
  for (const match of text.matchAll(dynamicDestructurePattern)) {
    addImportedNames(match[1]);
  }
}

const capabilitiesDir = join("src-tauri", "capabilities");
const granted = new Set();
for (const entry of readdirSync(capabilitiesDir, { withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
  const capability = JSON.parse(readFileSync(join(capabilitiesDir, entry.name), "utf8"));
  for (const permission of capability.permissions ?? []) {
    if (typeof permission === "string") {
      granted.add(permission);
    }
  }
}

const missing = [];
for (const command of usedCommands) {
  const permission = REQUIRED_PERMISSIONS[command];
  if (!granted.has(permission)) {
    missing.push(`${command} requires ${permission}`);
  }
}

if (usesConvertFileSrc) {
  const tauriConfig = JSON.parse(
    readFileSync(join("src-tauri", "tauri.conf.json"), "utf8"),
  );
  const assetProtocolEnabled =
    tauriConfig?.app?.security?.assetProtocol?.enable === true;
  if (!assetProtocolEnabled) {
    missing.push(
      "convertFileSrc is used but app.security.assetProtocol.enable is not true",
    );
  }
}

if (missing.length > 0) {
  console.error("Capability verification failed:");
  for (const item of missing) {
    console.error(`- ${item}`);
  }
  process.exit(1);
}

console.log(
  `Capability verification passed (${usedCommands.size} fs commands checked).`,
);
