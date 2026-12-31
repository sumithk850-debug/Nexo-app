/** Every commit KYVORIX makes on a user's repository names KYVORIX AI as co-author. */
export const KYVORIX_CO_AUTHOR = "Co-Authored-By: KYVORIX AI <noreply@nexo-app-delta.vercel.app>";

/** The message with the trailer added once. GitHub reads trailers from the last block of the message. */
export function withKyvorixCoAuthor(message: string): string {
  const body = message.trimEnd();
  const lines = body.split("\n");
  if (lines.some((line) => line.trim().toLowerCase() === KYVORIX_CO_AUTHOR.toLowerCase())) return body;
  // Join an existing trailer block (for example another Co-Authored-By) instead of starting a second one.
  const inTrailers = lines.length > 2 && /^(co-authored-by|signed-off-by):/i.test(lines[lines.length - 1].trim());
  return `${body}${inTrailers ? "\n" : "\n\n"}${KYVORIX_CO_AUTHOR}`;
}
