// KYVORIX AI — SQL that is never run through the Supabase integration. Pure so it can be verified directly.
/**
 * Statements that are never run through this integration, whatever the user approved.
 * Comments, quoted strings and whitespace tricks (a comment or newline between the words) are normalised first.
 */
export function findBlockedSqlStatement(sql: string): string | null {
  const normalised = sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ")
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/\s+/g, " ")
    .toUpperCase();
  const blocked = [
    "DROP DATABASE", "CREATE ROLE", "ALTER ROLE", "DROP ROLE", "CREATE USER", "DROP USER", "ALTER USER",
    "ALTER SYSTEM", "CREATE EXTENSION", "COPY PROGRAM", "PG_READ_SERVER_FILES", "PG_READ_FILE", "PG_WRITE_SERVER_FILES",
    "LO_IMPORT", "LO_EXPORT", "DBLINK", "SET ROLE", "SET SESSION AUTHORIZATION",
  ];
  const hit = blocked.find((keyword) => normalised.includes(keyword));
  if (hit) return hit;
  if (/\bCOPY\b[^;]*\b(?:TO|FROM)\s+PROGRAM\b/.test(normalised)) return "COPY PROGRAM";
  return null;
}
