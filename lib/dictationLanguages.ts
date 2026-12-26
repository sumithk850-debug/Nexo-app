// Languages offered for voice dictation (BCP-47 codes understood by the browser speech engine).
// Support still depends on the device; an unsupported choice is reported to the user.
export const DICTATION_LANGUAGES: ReadonlyArray<readonly [code: string, name: string, english: string]> = [
  ["si-LK", "සිංහල", "Sinhala"], ["en-US", "English (US)", "English"], ["en-GB", "English (UK)", "English"], ["en-IN", "English (India)", "English"], ["en-AU", "English (Australia)", "English"],
  ["ta-LK", "தமிழ் (இலங்கை)", "Tamil Sri Lanka"], ["ta-IN", "தமிழ் (இந்தியா)", "Tamil India"], ["hi-IN", "हिन्दी", "Hindi"], ["bn-BD", "বাংলা (বাংলাদেশ)", "Bengali Bangladesh"], ["bn-IN", "বাংলা (ভারত)", "Bengali India"],
  ["ur-PK", "اردو", "Urdu"], ["ar-SA", "العربية", "Arabic"], ["ar-EG", "العربية (مصر)", "Arabic Egypt"], ["zh-CN", "中文 (简体)", "Chinese Simplified Mandarin"], ["zh-TW", "中文 (繁體)", "Chinese Traditional Taiwan"],
  ["zh-HK", "中文 (香港)", "Chinese Hong Kong"], ["yue-Hant-HK", "粵語", "Cantonese"], ["ja-JP", "日本語", "Japanese"], ["ko-KR", "한국어", "Korean"], ["es-ES", "Español (España)", "Spanish Spain"],
  ["es-MX", "Español (México)", "Spanish Mexico"], ["es-US", "Español (EE. UU.)", "Spanish US"], ["fr-FR", "Français", "French"], ["fr-CA", "Français (Canada)", "French Canada"], ["de-DE", "Deutsch", "German"],
  ["pt-BR", "Português (Brasil)", "Portuguese Brazil"], ["pt-PT", "Português (Portugal)", "Portuguese Portugal"], ["ru-RU", "Русский", "Russian"], ["it-IT", "Italiano", "Italian"], ["id-ID", "Bahasa Indonesia", "Indonesian"],
  ["ms-MY", "Bahasa Melayu", "Malay"], ["th-TH", "ไทย", "Thai"], ["vi-VN", "Tiếng Việt", "Vietnamese"], ["tr-TR", "Türkçe", "Turkish"], ["nl-NL", "Nederlands", "Dutch"],
  ["pl-PL", "Polski", "Polish"], ["fa-IR", "فارسی", "Persian Farsi"], ["ml-IN", "മലയാളം", "Malayalam"], ["te-IN", "తెలుగు", "Telugu"], ["kn-IN", "ಕನ್ನಡ", "Kannada"],
  ["mr-IN", "मराठी", "Marathi"], ["gu-IN", "ગુજરાતી", "Gujarati"], ["pa-IN", "ਪੰਜਾਬੀ", "Punjabi"], ["ne-NP", "नेपाली", "Nepali"], ["my-MM", "မြန်မာ", "Burmese Myanmar"],
  ["km-KH", "ខ្មែរ", "Khmer"], ["lo-LA", "ລາວ", "Lao"], ["fil-PH", "Filipino", "Filipino Tagalog"], ["jv-ID", "Basa Jawa", "Javanese"], ["su-ID", "Basa Sunda", "Sundanese"],
  ["mn-MN", "Монгол", "Mongolian"], ["kk-KZ", "Қазақ", "Kazakh"], ["uz-UZ", "Oʻzbek", "Uzbek"], ["az-AZ", "Azərbaycan", "Azerbaijani"], ["ka-GE", "ქართული", "Georgian"],
  ["hy-AM", "Հայերեն", "Armenian"], ["he-IL", "עברית", "Hebrew"], ["el-GR", "Ελληνικά", "Greek"], ["uk-UA", "Українська", "Ukrainian"], ["bg-BG", "Български", "Bulgarian"],
  ["sr-RS", "Српски", "Serbian"], ["hr-HR", "Hrvatski", "Croatian"], ["bs-BA", "Bosanski", "Bosnian"], ["sl-SI", "Slovenščina", "Slovenian"], ["mk-MK", "Македонски", "Macedonian"],
  ["sq-AL", "Shqip", "Albanian"], ["ro-RO", "Română", "Romanian"], ["hu-HU", "Magyar", "Hungarian"], ["cs-CZ", "Čeština", "Czech"], ["sk-SK", "Slovenčina", "Slovak"],
  ["da-DK", "Dansk", "Danish"], ["sv-SE", "Svenska", "Swedish"], ["nb-NO", "Norsk", "Norwegian"], ["fi-FI", "Suomi", "Finnish"], ["is-IS", "Íslenska", "Icelandic"],
  ["et-EE", "Eesti", "Estonian"], ["lv-LV", "Latviešu", "Latvian"], ["lt-LT", "Lietuvių", "Lithuanian"], ["ga-IE", "Gaeilge", "Irish"], ["cy-GB", "Cymraeg", "Welsh"],
  ["mt-MT", "Malti", "Maltese"], ["ca-ES", "Català", "Catalan"], ["eu-ES", "Euskara", "Basque"], ["gl-ES", "Galego", "Galician"], ["af-ZA", "Afrikaans", "Afrikaans"],
  ["sw-KE", "Kiswahili", "Swahili"], ["am-ET", "አማርኛ", "Amharic"], ["so-SO", "Soomaali", "Somali"], ["zu-ZA", "isiZulu", "Zulu"], ["xh-ZA", "isiXhosa", "Xhosa"],
];

export function findDictationLanguage(code: string | null | undefined): string | null {
  if (!code) return null;
  const wanted = code.toLowerCase();
  return DICTATION_LANGUAGES.find(([item]) => item.toLowerCase() === wanted)?.[0] ?? null;
}

/** First offered language sharing the primary subtag, e.g. "ta" or "ta-SG" → "ta-LK". */
export function matchDictationLanguage(navigatorLang: string | null | undefined): string | null {
  const exact = findDictationLanguage(navigatorLang);
  if (exact) return exact;
  const primary = navigatorLang?.toLowerCase().split("-")[0];
  if (!primary) return null;
  const preferred: Record<string, string> = { en: "en-US", es: "es-ES", pt: "pt-BR", zh: "zh-CN", no: "nb-NO", tl: "fil-PH", iw: "he-IL", in: "id-ID" };
  return preferred[primary] ?? DICTATION_LANGUAGES.find(([item]) => item.toLowerCase().startsWith(`${primary}-`))?.[0] ?? null;
}

export function searchDictationLanguages(query: string) {
  const needle = query.trim().toLowerCase();
  return needle ? DICTATION_LANGUAGES.filter((row) => row.some((value) => value.toLowerCase().includes(needle))) : DICTATION_LANGUAGES;
}
