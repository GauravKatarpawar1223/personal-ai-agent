export type UnderstandingIntent =
  | "device.open_app"
  | "web.search"
  | "unknown";

export interface UnderstandingResult {
  originalInput: string;
  normalizedInput: string;
  intent: UnderstandingIntent;
  entities: {
    appName?: string;
    searchQuery?: string;
  };
  confidence: number;
  needsClarification: boolean;
  clarificationQuestion?: string;
  explanation: string;
}

const APP_ALIASES: Record<string, string> = {
  youtube: "YouTube",
  "you tube": "YouTube",
  "youtube app": "YouTube",
  chrome: "Chrome",
  "google chrome": "Chrome",
  whatsapp: "WhatsApp",
  "what's app": "WhatsApp",
  "whatsapp app": "WhatsApp",
  instagram: "Instagram",
  insta: "Instagram",
  gmail: "Gmail",
  "google maps": "Google Maps",
  maps: "Google Maps",
  settings: "Settings",
  calculator: "Calculator",
};

function normalizeInput(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[.!?,]+/g, " ")
    .replace(/\s+/g, " ");
}

function extractAppName(input: string): string | undefined {
  const cleaned = input
    .replace(/\b(on my phone|in my phone|mere phone mein|mere mobile mein)\b/gi, " ")
    .replace(/\b(please|bhai|mere|my|the|phone|mobile|app|par|mein)\b/gi, " ")
    .replace(/\b(open|launch|start|khol|kholo|kholna|chalao|karo|karna|kar|do)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  return APP_ALIASES[cleaned];
}

export function understandCommand(
  input: string
): UnderstandingResult {
  const normalizedInput = normalizeInput(input);

  const base = {
    originalInput: input,
    normalizedInput,
  };

  if (!normalizedInput) {
    return {
      ...base,
      intent: "unknown",
      entities: {},
      confidence: 0,
      needsClarification: true,
      clarificationQuestion: "What would you like me to do?",
      explanation: "Empty user input.",
    };
  }

  const openPattern =
    /\b(open|launch|start|khol|kholo|kholna|chalao)\b/i;

  if (openPattern.test(normalizedInput)) {
    const appName = extractAppName(normalizedInput);

    if (!appName) {
      return {
        ...base,
        intent: "device.open_app",
        entities: {},
        confidence: 0.35,
        needsClarification: true,
        clarificationQuestion: "Which app should I open?",
        explanation: "Opening intent detected, but app name is unclear.",
      };
    }

    return {
      ...base,
      intent: "device.open_app",
      entities: { appName },
      confidence: 0.95,
      needsClarification: false,
      explanation: `User wants to open ${appName}.`,
    };
  }

  const searchMatch = normalizedInput.match(
    /^(?:google\s+(?:par|pe|per)\s+)?(.+?)\s+search\s+kar(?:o|na|en)?$/
  );

  if (searchMatch?.[1]) {
    return {
      ...base,
      intent: "web.search",
      entities: { searchQuery: searchMatch[1].trim() },
      confidence: 0.90,
      needsClarification: false,
      explanation: "User wants to search the web.",
    };
  }

  return {
    ...base,
    intent: "unknown",
    entities: {},
    confidence: 0.1,
    needsClarification: true,
    clarificationQuestion:
      "I didn't understand that request. Can you rephrase it?",
    explanation: "No supported intent was detected.",
  };
}
