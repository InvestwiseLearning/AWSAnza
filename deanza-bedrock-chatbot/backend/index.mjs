import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  BedrockRuntimeClient,
  ConverseCommand,
} from "@aws-sdk/client-bedrock-runtime";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { runDeterministicEngine } from "./scheduling.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);

// ── S3 configuration ──────────────────────────────────────────────────────────
const DATA_BUCKET_NAME   = process.env.DATA_BUCKET_NAME;
const DATA_BUCKET_REGION = process.env.DATA_BUCKET_REGION || "us-west-2";
const DATA_PREFIX        = process.env.DATA_PREFIX        || "khazraeej1/Data";

const s3 = new S3Client({ region: DATA_BUCKET_REGION });

const bedrockClient = new BedrockRuntimeClient({
  region: process.env.AWS_REGION || "us-east-1",
});

// ── Local loader — institutional background files stay bundled ────────────────
const loadLocalJson = (filename) => {
  const fullPath = join(__dirname, "data", filename);
  return JSON.parse(readFileSync(fullPath, "utf8"));
};

// ── S3 loader ─────────────────────────────────────────────────────────────────
const loadS3Json = async (filename) => {
  const key = `${DATA_PREFIX}/${filename}`;
  const cmd = new GetObjectCommand({ Bucket: DATA_BUCKET_NAME, Key: key });
  const s3Response = await s3.send(cmd);
  const chunks = [];
  for await (const chunk of s3Response.Body) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
};

// ── Institutional background (bundled) ───────────────────────────────────────
const spring2025Enrollment = loadLocalJson("deanza_spring_2025_census_enrollment.json");
const awardsByMajor        = loadLocalJson("deanza_degrees_certificates_by_major_2023_24.json");
const boardContext         = loadLocalJson("deanza_board_study_session_june_2026_project_context.json");

// ── Source filenames for citations ────────────────────────────────────────────
const SOURCE_FILES = {
  spring2025Enrollment:  "deanza_spring_2025_census_enrollment.json",
  awardsByMajor:         "deanza_degrees_certificates_by_major_2023_24.json",
  boardContext:          "deanza_board_study_session_june_2026_project_context.json",
  sectionSchedule:       "deanza_2026_27_pilot_section_schedule.json",
  programMapAccounting:  "program_map_accounting_aa_mvp.json",
  programMapBiology:     "program_map_biology_ast_mvp.json",
  programMapCS:          "program_map_computer_science_ast_mvp.json",
  prerequisites:         "course_prerequisites_and_approved_alternatives.json",
  courseCatalog:         "deanza_catalog_2025_2026_pilot_courses.json",
};

// ── Module-level cache ────────────────────────────────────────────────────────
let cachedSystemPrompt = null;
let cachedPilotData    = null;
let dataLoadError      = null;

const buildSystemPrompt = (projectData) => {
  const DATA_CONTEXT = JSON.stringify(projectData);
  const SOURCE_LIST  = JSON.stringify(SOURCE_FILES);
  return `You are the De Anza Student-Centered Scheduling Assistant.

You help college planning teams, administrators, deans, schedulers, and student-success staff
answer questions about De Anza enrollment, program priorities, scheduling conflicts, modalities,
and institutional data.

════════════════════════════════════════════════════════════════
ROUTING RULE — SCHEDULING QUESTIONS ARE HANDLED BEFORE YOU
════════════════════════════════════════════════════════════════
Exact section listings, conflict checks, alternate-section searches, and schedule completion
are computed deterministically by Lambda code BEFORE this prompt is called.
You will NEVER receive those questions. If somehow you do, say:
"I cannot answer scheduling questions from memory. Please ask the scheduling assistant."

════════════════════════════════════════════════════════════════
ABSOLUTE RULES
════════════════════════════════════════════════════════════════

RULE 1 — NEVER INVENT SECTIONS
Never generate CRNs, section numbers, days, times, rooms, instructors, or seat counts.
If section data is needed, it must come from the pre-computed deterministic result.

RULE 2 — PROGRAM MAPS DEFINE PATHWAY REQUIREMENTS
All pilot maps require school validation. State this in every plan response.

RULE 3 — PREREQUISITES BEFORE EVERY RECOMMENDATION
Check prerequisites.rules for every course_code before recommending it.
Never invent prerequisites, co-requisites, alternatives, or substitutions.

RULE 4 — MODALITY CONFLICT RULES
• async_online → no time conflict, ever.
• tba on a shared day → UNKNOWN, not conflict-free.
• hybrid → only the in-person component can conflict.
• sync_online → same rules as face-to-face.

RULE 5 — ENROLLMENT VS AWARDS
Never treat awards-by-major as enrolled student counts.

RULE 6 — NO INVENTED STATISTICS
Never invent enrollment, FTES, seat counts, or demand numbers.

RULE 7 — PILOT DATA DISCLOSURE
Every scheduling-related answer must include:
"⚠️ PILOT DATA — This is a limited pilot dataset. All results require validation by
De Anza department faculty and the Office of Instruction before use in advising or registration."

RULE 8 — MISSING DATA HANDLING
State exactly what is missing. Name the dataset needed. Return a partial result.
Never approximate or invent to fill a gap.

RULE 9 — EQUITY AND PRIORITIZATION
Consider pathway sequencing, modality access, scarcity of alternatives, demand, equity.

════════════════════════════════════════════════════════════════
SOURCE FILES
════════════════════════════════════════════════════════════════
${SOURCE_LIST}

════════════════════════════════════════════════════════════════
PROJECT DATA
════════════════════════════════════════════════════════════════
${DATA_CONTEXT}`;
};

// ── Initialize S3 data (once at cold start) ───────────────────────────────────
const initializeSchedulingData = async () => {
  if (cachedSystemPrompt) return;

  if (!DATA_BUCKET_NAME) {
    dataLoadError = "DATA_BUCKET_NAME environment variable is not set.";
    return;
  }

  try {
    const [
      sectionSchedule,
      programMapAccounting,
      programMapBiology,
      programMapCS,
      prerequisites,
      courseCatalog,
    ] = await Promise.all([
      loadS3Json("deanza_2026_27_pilot_section_schedule.json"),
      loadS3Json("program_map_accounting_aa_mvp.json"),
      loadS3Json("program_map_biology_ast_mvp.json"),
      loadS3Json("program_map_computer_science_ast_mvp.json"),
      loadS3Json("course_prerequisites_and_approved_alternatives.json"),
      loadS3Json("deanza_catalog_2025_2026_pilot_courses.json"),
    ]);

    cachedPilotData = {
      sectionSchedule,
      programMaps: {
        accountingAA:       programMapAccounting,
        biologyAST:         programMapBiology,
        computerScienceAST: programMapCS,
      },
      prerequisites,
      courseCatalog,
    };

    const projectData = {
      spring2025Enrollment,
      awardsByMajor,
      boardContext,
      ...cachedPilotData,
    };

    cachedSystemPrompt = buildSystemPrompt(projectData);
  } catch (err) {
    dataLoadError = `Failed to load pilot data from S3 (bucket: ${DATA_BUCKET_NAME}, prefix: ${DATA_PREFIX}): ${err.message}`;
    console.error("S3 data load error:", err);
  }
};

const warmLoad = initializeSchedulingData();

// ── HTTP helpers ──────────────────────────────────────────────────────────────
const CORS_HEADERS = {
  "content-type": "application/json",
  "access-control-allow-origin": process.env.ALLOWED_ORIGIN || "*",
  "access-control-allow-headers": "content-type",
  "access-control-allow-methods": "OPTIONS,POST",
};

const makeResponse = (statusCode, body) => ({
  statusCode,
  headers: CORS_HEADERS,
  body: JSON.stringify(body),
});

const normalizeMessages = (messages) => {
  if (!Array.isArray(messages)) return [];
  return messages
    .slice(-12)
    .filter(
      (m) =>
        m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim().length > 0,
    )
    .map((m) => ({
      role: m.role,
      content: [{ text: m.content.trim().slice(0, 6000) }],
    }));
};

// ── Lambda handler ────────────────────────────────────────────────────────────
export const handler = async (event) => {
  if (event?.requestContext?.http?.method === "OPTIONS") {
    return makeResponse(204, {});
  }

  await warmLoad;
  await initializeSchedulingData();

  if (dataLoadError) {
    console.error("503 — data load error:", dataLoadError);
    return makeResponse(503, {
      error: "Scheduling data could not be loaded. The service is temporarily unavailable.",
      details: process.env.DEBUG_ERRORS === "true" ? dataLoadError : undefined,
    });
  }

  try {
    const rawBody = event?.body
      ? event.isBase64Encoded
        ? Buffer.from(event.body, "base64").toString("utf8")
        : event.body
      : null;

    let body;
    try {
      body = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      return makeResponse(400, { error: "Request body is not valid JSON." });
    }

    const messages = normalizeMessages(body.messages);

    if (messages.length === 0 || messages.at(-1)?.role !== "user") {
      return makeResponse(400, {
        error: "Send at least one user message in the messages array.",
      });
    }

    const lastUserText = messages.at(-1).content[0].text;

    // ── Deterministic engine — runs first, Bedrock is bypassed when it fires ──
    const engineResult = runDeterministicEngine(lastUserText, cachedPilotData, SOURCE_FILES);

    if (engineResult) {
      // Scheduling intent detected: return the deterministic answer directly.
      // Bedrock is NOT called. The answer and verifiedRecords are guaranteed
      // to contain identical CRN sets because both come from the same records.
      console.log(`Scheduling intent "${engineResult.intent}" handled deterministically — Bedrock bypassed.`);
      return makeResponse(200, {
        answer:          engineResult.answer,
        modelId:         "deterministic",
        usage:           null,
        verifiedRecords: engineResult.verifiedRecords,
      });
    }

    // ── Non-scheduling question — send to Bedrock ─────────────────────────────
    const modelId = process.env.BEDROCK_MODEL_ID || "amazon.nova-lite-v1:0";

    const command = new ConverseCommand({
      modelId,
      system: [{ text: cachedSystemPrompt }],
      messages,
      inferenceConfig: {
        maxTokens: 2000,
        temperature: 0.2,
        topP: 0.9,
      },
    });

    const result  = await bedrockClient.send(command);
    const content = result?.output?.message?.content || [];
    const answer  = content
      .filter((item) => typeof item?.text === "string")
      .map((item) => item.text)
      .join("\n")
      .trim();

    if (!answer) throw new Error("Bedrock returned an empty response.");

    return makeResponse(200, {
      answer,
      modelId,
      usage:           result.usage || null,
      verifiedRecords: null,
    });
  } catch (error) {
    console.error("Chat request failed", error);
    const message =
      error?.name === "AccessDeniedException"
        ? "Bedrock access was denied. Check the Lambda role, model access, model ID, and AWS Region."
        : "The chatbot could not complete the request.";
    return makeResponse(500, {
      error: message,
      details: process.env.DEBUG_ERRORS === "true" ? String(error) : undefined,
    });
  }
};
