// KYVORIX AI — safety deny-list for web research. This is a content-safety guard (it blocks searches on
// restricted topics before they reach the search provider); it does not decide what the user wants or which
// tool to use. That routing is the model's decision.

const RESTRICTED_TOPIC = /\b(?:firearms?|guns?|ammunition|weapon(?:s)?|switchblades?|knives|knifes|pepper spray|tasers?|explosives?|bombs?|grenades?|poisons?|toxic chemicals|illegal drugs|recreational drugs|marijuana|cannabis|thc|cocaine|heroin|methamphetamine|fentanyl|vapes?|tobacco|nicotine|alcohol|liquor|gambling|casino|sports betting|sportsbook|wagering|betting sites|dangerous challenge|dangerous stunt)\b/i;

export function isSafeWebResearchQuery(query: string): boolean {
  return !RESTRICTED_TOPIC.test(query);
}
