/** Removes credentials from command text and output before it is stored or shown. */
const TOKENS = /\b(?:gh[pousr]_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}|vc[pkir]_[A-Za-z0-9]{20,}|sbp_[A-Za-z0-9]{20,}|sb_secret_[A-Za-z0-9_-]{16,}|npm_[A-Za-z0-9]{30,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|gsk_[A-Za-z0-9]{20,}|tvly-[A-Za-z0-9-]{16,})/g;

export function redactSecrets(text: string, mark = "***"): string {
  return text
    .replace(TOKENS, mark)
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, mark)
    .replace(/(authorization\s*[:=]\s*(?:bearer|basic|token)\s+)[^\s"']+/gi, `$1${mark}`)
    // user:password@ inside an address
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@"']+:)[^\s/@"']+@/gi, `$1${mark}@`)
    // SOME_TOKEN=value, but not SOME_TOKEN=$OTHER
    .replace(/\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY|SERVICE_ROLE_KEY)[A-Z0-9_]*=)(["']?)(?![$*])[^\s"']{6,}\2/g, `$1$2${mark}$2`);
}
