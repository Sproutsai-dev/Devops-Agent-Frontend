/** Whether a chat may show ideas for another question. They are for an empty chat or a greeting, never for a question. */

const GREETING = /^(?:(?:hi+|hey+|hello|hii+|yo|hola|namaste|good\s+(?:morning|afternoon|evening)|thanks?|thank\s+you|ok(?:ay)?|test|help|start|there|team|bot|agent)[\s,.!?]*)+$|^[\s?!.]*$/i;

export function mayShowIdeas(questions: string[], working: boolean) {
  if (working || questions.length > 1) return false;
  return questions.every((question) => GREETING.test(question.trim()));
}
