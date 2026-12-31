import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { assertValidUtf8Text } from "../lib/textHygiene.mjs";

export const ALLOWED_BEDROCK_MODULES = new Set([
  "@minecraft/server",
  "@minecraft/server-ui",
  "@minecraft/server-admin",
  "@minecraft/server-net",
]);

export const ALLOWED_STABLE_SERVER_VERSIONS = new Set([
  "2.0.0",
  "2.1.0",
  "2.6.0",
  "2.12.0",
]);

export const ALLOWED_STABLE_SERVER_UI_VERSIONS = new Set([
  "2.0.0",
]);

/**
 * Strips `//` and `/* ... *\/` comments from JS source while preserving newlines
 * and keeping string/template literal contents intact.
 *
 * When `blankStrings` is true, characters inside string/template literals are
 * replaced with spaces (preserving quotes and newlines) so keyword/call scans
 * such as `require(...)` never match inside string literals.
 *
 * @param {string} source
 * @param {boolean} [blankStrings=false]
 * @returns {string}
 */
export function stripJsComments(source, blankStrings = false) {
  const out = [];
  const len = source.length;
  let i = 0;

  // Track template literal interpolation brace nesting: each item is brace depth inside `${...}`
  const templateBraceStack = [];

  while (i < len) {
    const ch = source[i];

    // Single or double quoted strings
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out.push(ch);
      i += 1;
      while (i < len) {
        const c = source[i];
        if (c === "\\") {
          out.push(blankStrings ? " " : c);
          i += 1;
          if (i < len) {
            out.push(source[i] === "\n" || source[i] === "\r" ? source[i] : blankStrings ? " " : source[i]);
            i += 1;
          }
          continue;
        }
        if (c === quote) {
          out.push(c);
          i += 1;
          break;
        }
        out.push(c === "\n" || c === "\r" ? c : blankStrings ? " " : c);
        i += 1;
      }
      continue;
    }

    // Template literals
    if (ch === "`") {
      out.push(ch);
      i += 1;
      while (i < len) {
        const c = source[i];
        if (c === "\\") {
          out.push(blankStrings ? " " : c);
          i += 1;
          if (i < len) {
            out.push(source[i] === "\n" || source[i] === "\r" ? source[i] : blankStrings ? " " : source[i]);
            i += 1;
          }
          continue;
        }
        if (c === "$" && i + 1 < len && source[i + 1] === "{") {
          out.push("${");
          i += 2;
          templateBraceStack.push(1);
          break;
        }
        if (c === "`") {
          out.push(c);
          i += 1;
          break;
        }
        out.push(c === "\n" || c === "\r" ? c : blankStrings ? " " : c);
        i += 1;
      }
      continue;
    }

    // Handle nested braces inside template literal `${...}`
    if (templateBraceStack.length > 0) {
      if (ch === "{") {
        templateBraceStack[templateBraceStack.length - 1] += 1;
      } else if (ch === "}") {
        templateBraceStack[templateBraceStack.length - 1] -= 1;
        if (templateBraceStack[templateBraceStack.length - 1] === 0) {
          templateBraceStack.pop();
          out.push("}");
          i += 1;
          // Resume reading template literal tail
          while (i < len) {
            const c = source[i];
            if (c === "\\") {
              out.push(blankStrings ? " " : c);
              i += 1;
              if (i < len) {
                out.push(source[i] === "\n" || source[i] === "\r" ? source[i] : blankStrings ? " " : source[i]);
                i += 1;
              }
              continue;
            }
            if (c === "$" && i + 1 < len && source[i + 1] === "{") {
              out.push("${");
              i += 2;
              templateBraceStack.push(1);
              break;
            }
            if (c === "`") {
              out.push(c);
              i += 1;
              break;
            }
            out.push(c === "\n" || c === "\r" ? c : blankStrings ? " " : c);
            i += 1;
          }
          continue;
        }
      }
    }

    // Line comment
    if (ch === "/" && i + 1 < len && source[i + 1] === "/") {
      out.push(" ", " ");
      i += 2;
      while (i < len && source[i] !== "\n" && source[i] !== "\r") {
        out.push(" ");
        i += 1;
      }
      continue;
    }

    // Block comment
    if (ch === "/" && i + 1 < len && source[i + 1] === "*") {
      out.push(" ", " ");
      i += 2;
      while (i < len) {
        if (source[i] === "*" && i + 1 < len && source[i + 1] === "/") {
          out.push(" ", " ");
          i += 2;
          break;
        }
        out.push(source[i] === "\n" || source[i] === "\r" ? source[i] : " ");
        i += 1;
      }
      continue;
    }

    out.push(ch);
    i += 1;
  }

  return out.join("");
}

/**
 * Recursively discovers all .js and .mjs files inside any `scripts/` folder under packsDir.
 *
 * @param {string} packsDir
 * @returns {string[]}
 */
export function discoverScriptFiles(packsDir) {
  const files = [];
  if (!fs.existsSync(packsDir)) {
    return files;
  }

  function walk(dir, insideScripts) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath, insideScripts || entry.name === "scripts");
      } else if (entry.isFile() && insideScripts) {
        if (entry.name.endsWith(".js") || entry.name.endsWith(".mjs")) {
          files.push(fullPath);
        }
      }
    }
  }

  walk(packsDir, false);
  return files;
}

/**
 * Runs `node --check` on an ESM script file.
 * `.js` files are copied to a temporary `.mjs` file in os.tmpdir() so Node
 * always parses them as ESM regardless of surrounding package.json files.
 *
 * @param {string} filePath
 * @returns {string | null} error message or null when valid
 */
function checkEsmSyntax(filePath) {
  const isMjs = filePath.endsWith(".mjs");
  if (isMjs) {
    try {
      execFileSync(process.execPath, ["--check", filePath], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      return null;
    } catch (err) {
      const stderr = err && typeof err === "object" && "stderr" in err ? String(err.stderr) : String(err);
      return `${filePath}: ESM syntax error:\n${stderr.trim()}`;
    }
  }

  const tmpFile = path.join(os.tmpdir(), `bedrock-esm-check-${crypto.randomUUID()}.mjs`);
  try {
    fs.copyFileSync(filePath, tmpFile);
    execFileSync(process.execPath, ["--check", tmpFile], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return null;
  } catch (err) {
    const rawStderr = err && typeof err === "object" && "stderr" in err ? String(err.stderr) : String(err);
    const remapped = rawStderr.split(tmpFile).join(filePath).trim();
    return `${filePath}: ESM syntax error:\n${remapped}`;
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // Ignore cleanup errors if temp file was never created
    }
  }
}

/**
 * Extracts static ESM import/re-export specifiers from comment-stripped JS source.
 *
 * @param {string} strippedSource
 * @returns {string[]}
 */
function extractModuleSpecifiers(strippedSource) {
  const specifiers = [];
  const patterns = [
    // import ... from "spec" | import "spec"
    /(?:^|[;\n])\s*import\s+(?:[\w$*,\s{}\n]+?\s+from\s+)?["']([^"']+)["']/gm,
    // export ... from "spec"
    /(?:^|[;\n])\s*export\s+(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s+from\s+["']([^"']+)["']/gm,
  ];

  for (const regex of patterns) {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(strippedSource)) !== null) {
      specifiers.push(match[1]);
    }
  }

  return specifiers;
}

/**
 * Validates ESM syntax, static imports/exports, and forbids CommonJS require()
 * across all pack script files under packsDir.
 *
 * @param {string} packsDir
 * @returns {{ ok: boolean, errors: string[], filesChecked: number }}
 */
export function checkScripts(packsDir) {
  const errors = [];
  const scriptFiles = discoverScriptFiles(packsDir);

  for (const filePath of scriptFiles) {
    let source;
    try {
      source = assertValidUtf8Text(filePath);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
      continue;
    }

    const syntaxErr = checkEsmSyntax(filePath);
    if (syntaxErr) {
      errors.push(syntaxErr);
      continue;
    }

    const noComments = stripJsComments(source, false);
    const noCommentsOrStrings = stripJsComments(source, true);

    // Reject CommonJS require(...) calls
    const requireRegex = /(?<![.$\w])require\s*\(/g;
    if (requireRegex.test(noCommentsOrStrings)) {
      errors.push(`${filePath}: CommonJS require() is forbidden in Bedrock ESM scripts`);
    }

    // Reject removed/deprecated Bedrock 1.x Script APIs (@minecraft/server 2.0.0 baseline)
    const bannedApiChecks = [
      {
        regex: /\.isValid\s*\(/,
        message: "removed .isValid() method call is forbidden in @minecraft/server 2.0.0 (use boolean .isValid property)",
      },
      {
        regex: /\.runCommandAsync\s*\(/,
        message: "removed .runCommandAsync() call is forbidden in @minecraft/server 2.0.0 (use synchronous .runCommand())",
      },
      {
        regex: /\.worldInitialize\b/,
        message: "deprecated .worldInitialize event is forbidden in @minecraft/server 2.0.0 (use .worldLoad)",
      },
    ];
    for (const check of bannedApiChecks) {
      if (check.regex.test(noCommentsOrStrings)) {
        errors.push(`${filePath}: ${check.message}`);
      }
    }

    const specifiers = extractModuleSpecifiers(noComments);
    for (const spec of specifiers) {
      if (spec.startsWith("./") || spec.startsWith("../")) {
        const resolved = path.resolve(path.dirname(filePath), spec);
        if (!resolved.endsWith(".js") && !resolved.endsWith(".mjs")) {
          errors.push(
            `${filePath}: relative import "${spec}" must include an explicit .js or .mjs extension`,
          );
          continue;
        }
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
          errors.push(`${filePath}: broken relative import "${spec}" (resolved to ${resolved})`);
        }
      } else if (spec.startsWith("/") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(spec)) {
        errors.push(`${filePath}: absolute or protocol import "${spec}" is not allowed`);
      } else if (!ALLOWED_BEDROCK_MODULES.has(spec)) {
        errors.push(
          `${filePath}: disallowed bare import "${spec}" (allowed: ${[...ALLOWED_BEDROCK_MODULES].join(", ")})`,
        );
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    filesChecked: scriptFiles.length,
  };
}
