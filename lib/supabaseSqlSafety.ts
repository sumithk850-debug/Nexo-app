export interface SqlSafetyResult { valid: boolean; reason?: string; statementCount: number; firstKeyword: string; }

/** Conservative SQL boundary for the approval-gated Supabase SQL action. */
export function validateApprovedSql(input: unknown): SqlSafetyResult {
  if (typeof input !== "string" || !input.trim() || input.length > 20_000) {
    return { valid: false, reason: "SQL must be a non-empty statement no longer than 20,000 characters.", statementCount: 0, firstKeyword: "" };
  }
  let state: "normal" | "single" | "double" | "line" | "block" | "dollar" = "normal";
  let dollarTag = "";
  let statementCount = 1;
  let lastSeparatorWasTerminal = false;
  let token = "";
  const tokens: string[] = [];
  const flush = () => { if (token) { tokens.push(token.toUpperCase()); token = ""; } };
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];
    if (state === "single") { if (ch === "'" && next === "'") i += 1; else if (ch === "'") state = "normal"; continue; }
    if (state === "double") { if (ch === '"' && next === '"') i += 1; else if (ch === '"') state = "normal"; continue; }
    if (state === "line") { if (ch === "\\n") state = "normal"; continue; }
    if (state === "block") { if (ch === "*" && next === "/") { state = "normal"; i += 1; } continue; }
    if (state === "dollar") { if (input.startsWith(dollarTag, i)) { i += dollarTag.length - 1; state = "normal"; } continue; }
    if (ch === "'" ) { flush(); state = "single"; continue; }
    if (ch === '"') { flush(); state = "double"; continue; }
    if (ch === "-" && next === "-") { flush(); state = "line"; i += 1; continue; }
    if (ch === "/" && next === "*") { flush(); state = "block"; i += 1; continue; }
    if (ch === "$" ) {
      const match = input.slice(i).match(/^\\$[A-Za-z_0-9]*\\$/);
      if (match) { flush(); dollarTag = match[0]; state = "dollar"; i += dollarTag.length - 1; continue; }
    }
    if (ch === ";") { flush(); statementCount += 1; lastSeparatorWasTerminal = true; continue; }
    if (!/\\s/.test(ch)) lastSeparatorWasTerminal = false;
    if (/[A-Za-z_]/.test(ch)) token += ch;
    else flush();
  }
  flush();
  if (state === "single" || state === "double" || state === "block" || state === "dollar") return { valid: false, reason: "SQL contains an unterminated quoted value or comment.", statementCount, firstKeyword: tokens[0] ?? "" };
  // Only discount a trailing separator that the lexer actually saw outside
  // strings/comments. A semicolon inside a trailing line comment is not SQL.
  const meaningfulStatements = statementCount - (lastSeparatorWasTerminal ? 1 : 0);
  const firstKeyword = tokens[0] ?? "";
  if (meaningfulStatements !== 1) return { valid: false, reason: "Only one SQL statement is allowed per approval.", statementCount: meaningfulStatements, firstKeyword };
  const normalized = tokens.join(" ");
  const blocked = [
    /\bDROP\s+(?:DATABASE|ROLE|USER|OWNED|TABLESPACE|SUBSCRIPTION|TABLE|SCHEMA|FUNCTION|PROCEDURE|TRIGGER|TYPE|SEQUENCE)\b/,
    /\bALTER\s+(?:ROLE|USER|SYSTEM)\b/,
    /\bALTER\s+TABLE\b.*\bDROP\b/,
    /\bCREATE\s+(?:ROLE|USER|EXTENSION)\b/,
    /\b(?:GRANT|REVOKE|TRUNCATE|VACUUM|CLUSTER|REINDEX)\b/,
    /\b(?:DO|CALL|EXECUTE)\b/,
    /\bCOPY\b.*\bPROGRAM\b/,
  ];
  if (blocked.some((pattern) => pattern.test(normalized))) return { valid: false, reason: "This SQL contains a privileged or destructive operation that KYVORIX blocks.", statementCount: meaningfulStatements, firstKeyword };
  if (!["SELECT", "INSERT", "UPDATE", "DELETE", "CREATE", "ALTER", "WITH", "COMMENT"].includes(firstKeyword)) {
    return { valid: false, reason: "This SQL statement type is not allowed through the approval endpoint.", statementCount: meaningfulStatements, firstKeyword };
  }
  return { valid: true, statementCount: meaningfulStatements, firstKeyword };
}
