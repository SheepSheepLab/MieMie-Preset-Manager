type Prompt = { id: string; name: string; content: string; enabled: boolean };
type Libraries = Record<'requirements' | 'plannings' | 'writers', Prompt[]>;
export const DEFAULT_PROMPT_LIBRARIES: Libraries;
export function withDefaultPrompts(helpers: { getVariables(scope: { type: 'extension'; extension_id: string }): unknown }): {
  getVariables(scope: { type: 'extension'; extension_id: string }): Libraries & Record<string, unknown>;
};
