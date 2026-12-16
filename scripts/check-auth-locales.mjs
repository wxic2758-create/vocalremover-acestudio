import { readFileSync } from "node:fs";
import ts from "typescript";

const codes = "en ar ca cs da de el es-ES es-MX fi fr-FR fr-CA he hi hr hu id it ja ko ms nl no pl pt-BR pt-PT ro ru sk sv th tr uk vi zh-CN zh-TW".toLowerCase().split(" ");
const requiredKeys = "analyticsConsent authSignIn authUnavailable authAccount authSignOut authCancelled authError previewSignIn modelFirstUse modelInitializing modelReadyBytes modelCachedBytes".split(" ");
const source = ts.createSourceFile("lib/ui-strings.ts", readFileSync("lib/ui-strings.ts", "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

function properties(object) {
  if (object && ts.isSatisfiesExpression(object)) object = object.expression;
  if (!object || !ts.isObjectLiteralExpression(object)) throw new Error("Expected a locale object");
  const entries = new Map();
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property)) throw new Error("Unexpected locale entry");
    const name = property.name.getText(source).replace(/^['"]|['"]$/g, "");
    if (entries.has(name)) throw new Error(`Duplicate key: ${name}`);
    entries.set(name, property.initializer);
  }
  return entries;
}

function variable(name) {
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const declaration = statement.declarationList.declarations.find((entry) => entry.name.getText(source) === name);
    if (declaration) return declaration.initializer;
  }
  throw new Error(`Missing ${name}`);
}

const primary = properties(variable("primary"));
const translations = properties(variable("translations"));
const found = ["en", ...translations.keys()];
for (const code of codes) if (!found.includes(code)) throw new Error(`Missing locale: ${code}`);
for (const code of found) if (!codes.includes(code)) throw new Error(`Unexpected locale: ${code}`);
for (const code of codes) {
  const dictionary = code === "en" ? primary : properties(translations.get(code));
  for (const key of requiredKeys) {
    const entry = dictionary.get(key);
    // The preview-only notice must be localized yet absent in production.
    const value = key === "previewSignIn" && entry && ts.isConditionalExpression(entry) ? entry.whenTrue : entry;
    if (key === "previewSignIn" && (!entry || !ts.isConditionalExpression(entry) || entry.whenFalse.getText(source) !== '""'))
      throw new Error("Unconditional preview notice in " + code);
    if (!value || !ts.isStringLiteralLike(value) || !value.text.trim()) throw new Error(`Missing ${code}.${key}`);
  }
}
console.log(`Account and model copy: ${codes.length} locales, ${requiredKeys.length} complete keys each`);
