import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  BedrockRuntimeClient,
  ConverseCommand,
} from "@aws-sdk/client-bedrock-runtime";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const loadJson = (filename) => {
  const fullPath = join(__dirname, "data", filename);
  return JSON.parse(readFileSync(fullPath, "utf8"));
};

const projectData = {
  spring2025Enrollment: loadJson("deanza_spring_2025_census_enrollment.json"),
  awardsByMajor: loadJson("deanza_degrees_certificates_by_major_2023_24.json"),
  boardContext: loadJson("deanza_board_study_session_june_2026_project_context.json"),
};

const DATA_CONTEXT = JSON.stringify(projectData);

const SYSTEM_PROMPT = `You are the De Anza Student-Centered Scheduling Assistant.

Your job is to help a college planning team understand scheduling conflicts, student needs, pathway feasibility, enrollment patterns, modalities, and which academic programs should be prioritized.

Rules:
1. Use the supplied project data as the primary source of truth.
2. Clearly distinguish current enrollment, course enrollment, declared majors, and degrees/certificates awarded.
3. Never treat awards-by-major as the number of currently enrolled students in that major.
4. When the data does not answer a question, say what is missing and identify the exact dataset the college should provide.
5. Prefer concise, decision-oriented answers for administrators, deans, schedulers, and student-success teams.
6. When recommending scheduling priorities, consider pathway sequencing, course conflicts, modality, scarcity of alternatives, enrollment demand, transfer/graduation impact, and equity.
7. Do not invent statistics.

PROJECT DATA:
${DATA_CONTEXT}`;

const client = new BedrockRuntimeClient({
  region: process.env.AWS_REGION || "us-east-1",
});

const headers = {
  "content-type": "application/json",
  "access-control-allow-origin": process.env.ALLOWED_ORIGIN || "*",
  "access-control-allow-headers": "content-type",
  "access-control-allow-methods": "OPTIONS,POST",
};

const response = (statusCode, body) => ({
  statusCode,
  headers,
  body: JSON.stringify(body),
});

const normalizeMessages = (messages) => {
  if (!Array.isArray(messages)) return [];

  return messages
    .slice(-12)
    .filter(
      (message) =>
        message &&
        (message.role === "user" || message.role === "assistant") &&
        typeof message.content === "string" &&
        message.content.trim().length > 0,
    )
    .map((message) => ({
      role: message.role,
      content: [{ text: message.content.trim().slice(0, 6000) }],
    }));
};

export const handler = async (event) => {
  if (event?.requestContext?.http?.method === "OPTIONS") {
    return response(204, {});
  }

  try {
    const body = event?.body ? JSON.parse(event.body) : {};
    const messages = normalizeMessages(body.messages);

    if (messages.length === 0 || messages.at(-1)?.role !== "user") {
      return response(400, {
        error: "Send at least one user message in the messages array.",
      });
    }

    const modelId = process.env.BEDROCK_MODEL_ID || "amazon.nova-lite-v1:0";

    const command = new ConverseCommand({
      modelId,
      system: [{ text: SYSTEM_PROMPT }],
      messages,
      inferenceConfig: {
        maxTokens: 900,
        temperature: 0.2,
        topP: 0.9,
      },
    });

    const result = await client.send(command);
    const content = result?.output?.message?.content || [];
    const answer = content
      .filter((item) => typeof item?.text === "string")
      .map((item) => item.text)
      .join("\n")
      .trim();

    if (!answer) {
      throw new Error("Bedrock returned an empty response.");
    }

    return response(200, {
      answer,
      modelId,
      usage: result.usage || null,
    });
  } catch (error) {
    console.error("Chat request failed", error);

    const message =
      error?.name === "AccessDeniedException"
        ? "Bedrock access was denied. Check the Lambda role, model access, model ID, and AWS Region."
        : "The chatbot could not complete the request.";

    return response(500, {
      error: message,
      details: process.env.DEBUG_ERRORS === "true" ? String(error) : undefined,
    });
  }
};
