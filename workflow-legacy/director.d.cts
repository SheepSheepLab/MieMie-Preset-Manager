type Message = Record<string, unknown>;
type Prompt = { id: string; name: string; content: string; enabled: boolean };
type Resolve = (text: string) => string;
type Fragment = { sourceId?: string; text: string };

export function plainMessages(messages: Message[]): Message[];
export function extractScene(report: string): string;
export function writerPrompt(entries: Prompt[], resolve: Resolve): string;
export function writerMessages(original: Message[], report: string, driverText: string | undefined,
  instruction: string, playerIndex: number): { messages: Message[]; driverIndex: number; playerIndex: number };
export function expertMessages(messages: Message[]): Message[];
export function planningFromPreset(preset: unknown, resolve: Resolve): object;
export function expertFilterFromPreset(preset: unknown, resolve: Resolve): Fragment[];
export function filterExpertContext(messages: Message[], fragments: Fragment[], insertion: string): { messages: Message[] };
export function requirementText(entries: Prompt[], planning: object, customPlanning: Prompt[], resolve: Resolve): string;
