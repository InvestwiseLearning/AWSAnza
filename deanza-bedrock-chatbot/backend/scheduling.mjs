/**
 * scheduling.mjs
 *
 * Deterministic scheduling engine for the De Anza chatbot.
 *
 * ALL factual values (CRNs, section numbers, days, times, modalities) come
 * exclusively from the parsed JSON records passed in.  No values are invented,
 * assumed, or inferred beyond what the data contains.
 *
 * Bedrock receives the computed records and explains them conversationally.
 * It must never alter, add, or replace any field in those records.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Time helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Convert "HH:MM" to total minutes since midnight for numeric comparison.
 * Returns null for null, undefined, "TBA", or any non-string value.
 */
export const parseTime = (t) => {
  if (typeof t !== "string" || t.toUpperCase() === "TBA") return null;
  const [h, m] = t.split(":").map(Number);
  if (isNaN(h) || isNaN(m)) return null;
  return h * 60 + m;
};

// ─────────────────────────────────────────────────────────────────────────────
// Intent parser
// ─────────────────────────────────────────────────────────────────────────────

/**
 * TERM_WORDS — season words that introduce an academic term.
 * These must never be mistaken for course-subject prefixes.
 */
const TERM_WORDS = new Set(["fall", "winter", "spring", "summer"]);

/**
 * extractTerm — pull "Fall 2026", "Spring 2027", etc. from user text.
 * Returns a title-cased string like "Fall 2026", or null.
 */
export const extractTerm = (text) => {
  const m = text.match(/\b(fall|winter|spring|summer)\s+(20\d{2})\b/i);
  if (!m) return null;
  const season = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase();
  return `${season} ${m[2]}`;
};

/**
 * buildKnownCourseCodes — collect the distinct course_code values present in
 * the sections array.  This is the authoritative list of what the pilot
 * dataset actually contains.
 *
 * @param {object[]} sections
 * @returns {string[]}  e.g. ["ACCT 1A", "BIOL 6A", "CIS 22A", ...]
 */
export const buildKnownCourseCodes = (sections) => {
  if (!Array.isArray(sections)) return [];
  const seen = new Set();
  for (const s of sections) {
    const code = (s?.course_code ?? "").trim().toUpperCase();
    if (code) seen.add(code);
  }
  return [...seen];
};

/**
 * extractCourseCode — find a course code from the user's text by matching
 * against the known codes in the pilot dataset.
 *
 * Strategy:
 *   1. Remove any term season words ("fall", "winter", "spring", "summer") and
 *      the year that follows them so they can never match as course subjects.
 *   2. For each known course code (e.g. "ACCT 1A"), test whether the cleaned
 *      text contains it (case-insensitive, with word boundaries around the
 *      subject prefix and the number part).
 *   3. Return the first match, or null if none found.
 *
 * @param {string}   text        – raw user message
 * @param {string[]} knownCodes  – output of buildKnownCourseCodes()
 * @returns {string|null}  matched course code in canonical form, e.g. "ACCT 1A"
 */
export const extractCourseCode = (text, knownCodes) => {
  // Step 1 — strip term season+year to prevent "FALL 2026" matching as a course
  const cleaned = text.replace(/\b(fall|winter|spring|summer)\s+20\d{2}\b/gi, " ");

  // Step 2 — try each known code
  for (const code of knownCodes) {
    // Escape spaces in the code for use in regex: "ACCT 1A" → "ACCT\s+1A"
    const escaped = code.replace(/\s+/g, "\\s+");
    const re = new RegExp(`\\b${escaped}\\b`, "i");
    if (re.test(cleaned)) return code;
  }
  return null;
};

/**
 * parseIntent — derive scheduling intent and parameters from a user message.
 *
 * Requires the live sections array so course codes are matched against real
 * data, not a generic regex that can match season words as course prefixes.
 *
 * Returns { intent, params } or null when no scheduling action is detected.
 *
 * Intents:
 *   "list_sections"   — user wants to see available sections for a course
 *   "check_conflict"  — user mentions two CRNs and asks about a conflict
 *   "find_alternates" — user wants an alternative to a specific CRN
 *
 * @param {string}   text      – raw user message
 * @param {object[]} sections  – live sections array from pilot data
 * @returns {{ intent: string, params: object }|null}
 */
export const parseIntent = (text, sections) => {
  const knownCodes = buildKnownCourseCodes(sections);
  const term       = extractTerm(text);
  const courseCode = extractCourseCode(text, knownCodes);
  const t          = text.toLowerCase();

  // ── list_sections ─────────────────────────────────────────────────────────
  // Triggered by any query asking to see or list sections/CRNs for a course.
  const isListQuery =
    /\b(what|list|show|find|which|available|all)\b/.test(t) &&
    /\b(section|crn|class|course|offering)\b/.test(t);

  if (isListQuery && courseCode) {
    return { intent: "list_sections", params: { course_code: courseCode, term } };
  }

  // ── check_conflict ────────────────────────────────────────────────────────
  // Triggered when the user explicitly mentions two CRN numbers.
  const crnMatches = [...text.matchAll(/\bCRN\s*[:#]?\s*(\w+)\b/gi)].map((m) => m[1]);
  if (crnMatches.length >= 2) {
    return { intent: "check_conflict", params: { crnA: crnMatches[0], crnB: crnMatches[1] } };
  }

  // ── find_alternates ───────────────────────────────────────────────────────
  const isAlternateQuery = /\b(alternative|alternate|instead|swap|replace|conflict)\b/.test(t);
  if (isAlternateQuery && courseCode) {
    const crnMatch = text.match(/\bCRN\s*[:#]?\s*(\w+)\b/i);
    return {
      intent: "find_alternates",
      params: { course_code: courseCode, term, conflictedCrn: crnMatch?.[1] ?? null },
    };
  }

  return null;
};

// ─────────────────────────────────────────────────────────────────────────────
// Conflict detection
// ─────────────────────────────────────────────────────────────────────────────

/**
 * timesConflict — determine whether two sections have a meeting-time conflict.
 *
 * Returns one of three values:
 *   "conflict"    – sections share ≥1 day AND their time windows overlap
 *   "no_conflict" – no shared day, or times are confirmed non-overlapping
 *   "unknown"     – TBA modality or null/TBA times on a shared day
 *
 * Async-online sections never produce a conflict.
 *
 * @param {object} a
 * @param {object} b
 * @returns {"conflict"|"no_conflict"|"unknown"}
 */
export const timesConflict = (a, b) => {
  if (a.modality === "async_online" || b.modality === "async_online") {
    return "no_conflict";
  }

  const daysA = Array.isArray(a.days) ? a.days.filter((d) => d && d.toUpperCase() !== "TBA") : [];
  const daysB = Array.isArray(b.days) ? b.days.filter((d) => d && d.toUpperCase() !== "TBA") : [];
  const sharedDays = daysA.filter((d) => daysB.includes(d));

  if (sharedDays.length === 0) return "no_conflict";

  const aTba = a.modality === "tba" || parseTime(a.start_time) === null || parseTime(a.end_time) === null;
  const bTba = b.modality === "tba" || parseTime(b.start_time) === null || parseTime(b.end_time) === null;

  if (aTba || bTba) return "unknown";

  const startA = parseTime(a.start_time);
  const endA   = parseTime(a.end_time);
  const startB = parseTime(b.start_time);
  const endB   = parseTime(b.end_time);

  return (startA < endB && startB < endA) ? "conflict" : "no_conflict";
};

// ─────────────────────────────────────────────────────────────────────────────
// Core scheduling functions
// ─────────────────────────────────────────────────────────────────────────────

/**
 * findSections — filter sections from the pilot schedule.
 *
 * @param {object[]} sections
 * @param {object}   opts
 * @param {string}   opts.course_code  required; exact match (case-insensitive trim)
 * @param {string}   [opts.term]       optional; exact match (case-insensitive trim)
 * @param {string}   [opts.modality]   optional; exact match (case-insensitive trim)
 * @returns {object[]} unmodified matching records
 */
export const findSections = (sections, { course_code, term, modality } = {}) => {
  if (!Array.isArray(sections) || !course_code) return [];

  const normCode     = course_code.trim().toUpperCase();
  const normTerm     = term     ? term.trim().toLowerCase()     : null;
  const normModality = modality ? modality.trim().toLowerCase() : null;

  return sections.filter((s) => {
    if (!s || typeof s !== "object") return false;
    if ((s.course_code ?? "").trim().toUpperCase() !== normCode) return false;
    if (normTerm     && (s.term     ?? "").trim().toLowerCase() !== normTerm)     return false;
    if (normModality && (s.modality ?? "").trim().toLowerCase() !== normModality) return false;
    return true;
  });
};

/**
 * checkConflict — check whether two specific sections conflict.
 *
 * @param {object[]} sections
 * @param {string}   crnA
 * @param {string}   crnB
 * @returns {{ status, sectionA, sectionB, detail }}
 */
export const checkConflict = (sections, crnA, crnB) => {
  const sA = sections.find((s) => s.crn === crnA);
  const sB = sections.find((s) => s.crn === crnB);

  if (!sA || !sB) {
    return {
      status: "crn_not_found",
      sectionA: sA ?? null,
      sectionB: sB ?? null,
      detail: `CRN(s) not found in pilot dataset: ${[!sA && crnA, !sB && crnB].filter(Boolean).join(", ")}`,
    };
  }

  const status = timesConflict(sA, sB);
  const detailMap = {
    conflict:    `CRN ${crnA} and CRN ${crnB} share day(s) and have overlapping times.`,
    no_conflict: `CRN ${crnA} and CRN ${crnB} do not conflict.`,
    unknown:     `CRN ${crnA} and/or CRN ${crnB} has TBA or missing times on a shared day. Conflict status is unknown until the school confirms the schedule.`,
  };
  return { status, sectionA: sA, sectionB: sB, detail: detailMap[status] };
};

/**
 * findAlternates — find other sections of the same course that do not conflict
 * with a blocker section.
 *
 * @param {object[]} sections
 * @param {string}   conflictedCrn
 * @param {string}   blockerCrn
 * @returns {{ alternates, unavailable, detail }}
 */
export const findAlternates = (sections, conflictedCrn, blockerCrn) => {
  const conflicted = sections.find((s) => s.crn === conflictedCrn);
  const blocker    = sections.find((s) => s.crn === blockerCrn);

  if (!conflicted) return { alternates: [], unavailable: true, detail: `CRN ${conflictedCrn} not found in pilot dataset.` };
  if (!blocker)    return { alternates: [], unavailable: true, detail: `CRN ${blockerCrn} not found in pilot dataset.` };

  const sameCourse = sections.filter(
    (s) => s.crn !== conflictedCrn &&
           (s.course_code ?? "").trim().toUpperCase() === (conflicted.course_code ?? "").trim().toUpperCase() &&
           (s.term ?? "") === (conflicted.term ?? ""),
  );
  const alternates = sameCourse.filter((s) => timesConflict(s, blocker) !== "conflict");

  const detail = alternates.length > 0
    ? `Found ${alternates.length} alternate section(s) of ${conflicted.course_code} that do not conflict with CRN ${blockerCrn}.`
    : `No alternate sections of ${conflicted.course_code} are free of conflict with CRN ${blockerCrn} in the pilot dataset.`;

  return { alternates, unavailable: alternates.length === 0, detail };
};

/**
 * completeSchedule — greedily fill neededCourses around fixedCrns.
 *
 * @param {object[]} sections
 * @param {string[]} fixedCrns
 * @param {string[]} neededCourses
 * @param {string}   [term]
 * @returns {{ selected, fixed, unresolved, conflicts, feasibility_status }}
 */
export const completeSchedule = (sections, fixedCrns, neededCourses, term) => {
  const fixed = fixedCrns.map((crn) => sections.find((s) => s.crn === crn)).filter(Boolean);
  const chosen = [...fixed];
  const selected = [];
  const unresolved = [];
  const unknownPairs = [];

  for (const courseCode of neededCourses) {
    const normCode = courseCode.trim().toUpperCase();
    const candidates = sections.filter(
      (s) => (s.course_code ?? "").trim().toUpperCase() === normCode &&
              (!term || (s.term ?? "").trim().toLowerCase() === term.trim().toLowerCase()),
    );

    if (candidates.length === 0) { unresolved.push(courseCode); continue; }

    let placed = false;
    for (const candidate of candidates) {
      let ok = true;
      for (const existing of chosen) {
        const status = timesConflict(candidate, existing);
        if (status === "conflict") { ok = false; break; }
        if (status === "unknown") unknownPairs.push({ candidateCrn: candidate.crn, existingCrn: existing.crn });
      }
      if (ok) { selected.push(candidate); chosen.push(candidate); placed = true; break; }
    }
    if (!placed) unresolved.push(courseCode);
  }

  const feasibility_status =
    unresolved.length === 0               ? "feasible"   :
    unresolved.length === neededCourses.length ? "infeasible" : "partial";

  return { selected, fixed, unresolved, conflicts: unknownPairs, feasibility_status };
};

// ─────────────────────────────────────────────────────────────────────────────
// Deterministic formatters  (Bedrock is NOT used for these)
// ─────────────────────────────────────────────────────────────────────────────

const SECTION_SCHEDULE_FILENAME = "deanza_2026_27_pilot_section_schedule.json";

/**
 * formatSectionRow — one-line summary for a single section record.
 */
export const formatSectionSummary = (s) => {
  const days  = Array.isArray(s.days) && s.days.length > 0 ? s.days.join("/") : "TBA";
  const time  = s.start_time && s.end_time ? `${s.start_time}–${s.end_time}` : "TBA";
  const seats = s.seats_available != null ? `${s.seats_available} seats available` : "seat count unknown";
  return `CRN ${s.crn}${s.section ? ` (section ${s.section})` : ""} | ${s.course_code} — ${s.title} | ${days} ${time} | ${s.modality} | ${seats}`;
};

/**
 * formatListSectionsAnswer — produce the complete, deterministic text answer
 * for a list_sections request.
 *
 * This is the ONLY text that goes back to the user for this intent.
 * Bedrock is bypassed entirely.  No CRN, time, day, or modality value is
 * generated here — every value comes directly from the found records.
 *
 * @param {object}   params   – { course_code, term }
 * @param {object[]} found    – records returned by findSections()
 * @param {string}   sourceFilename
 * @returns {string}
 */
export const formatListSectionsAnswer = (params, found, sourceFilename = SECTION_SCHEDULE_FILENAME) => {
  const courseLabel = params.course_code;
  const termLabel   = params.term ?? "all terms";

  if (found.length === 0) {
    return [
      `No verified sections were found in the limited pilot dataset.`,
      ``,
      `Course requested: ${courseLabel}`,
      `Term requested:   ${termLabel}`,
      `Source: ${sourceFilename}`,
      ``,
      `⚠️ PILOT DATA — This is a limited pilot dataset. Results require validation by De Anza`,
      `department faculty and the Office of Instruction before use in advising or registration.`,
    ].join("\n");
  }

  const rows = found.map((s, i) => {
    const days    = Array.isArray(s.days) && s.days.length > 0 ? s.days.join(", ") : "TBA";
    const start   = s.start_time ?? "TBA";
    const end     = s.end_time   ?? "TBA";
    const section = s.section    ? ` / Section ${s.section}` : "";
    const seats   = s.seats_available != null
      ? `${s.seats_available} of ${s.seats_total} seats available`
      : "seat count not in pilot data";
    return [
      `Section ${i + 1}`,
      `  Course:    ${s.course_code} — ${s.title}`,
      `  CRN:       ${s.crn}${section}`,
      `  Term:      ${s.term}`,
      `  Modality:  ${s.modality}`,
      `  Days:      ${days}`,
      `  Time:      ${start}–${end}`,
      `  Seats:     ${seats}`,
    ].join("\n");
  });

  return [
    `Fall 2026 ${courseLabel} sections in the pilot dataset (${found.length} found):`,
    ``,
    rows.join("\n\n"),
    ``,
    `Source: ${sourceFilename}`,
    ``,
    `⚠️ PILOT DATA — This is a limited pilot dataset. All results require validation by De Anza`,
    `department faculty and the Office of Instruction before use in advising or registration.`,
  ].join("\n");
};

/**
 * runDeterministicEngine — compute the full scheduling result for a user message.
 *
 * Returns null when no scheduling intent is detected (caller should use Bedrock).
 * Returns { intent, params, answer, verifiedRecords } when an intent is detected;
 * the caller must return answer directly WITHOUT calling Bedrock.
 *
 * @param {string}   userText
 * @param {object}   pilotData  – { sectionSchedule, ... }
 * @param {object}   sourceFiles – SOURCE_FILES map
 * @returns {{ intent, params, answer, verifiedRecords }|null}
 */
export const runDeterministicEngine = (userText, pilotData, sourceFiles) => {
  if (!pilotData) return null;

  const sections = pilotData.sectionSchedule?.sections ?? [];
  const detected = parseIntent(userText, sections);
  if (!detected) return null;

  const { intent, params } = detected;
  const scheduleFile = sourceFiles?.sectionSchedule ?? SECTION_SCHEDULE_FILENAME;

  // ── list_sections ──────────────────────────────────────────────────────────
  if (intent === "list_sections") {
    const found = findSections(sections, {
      course_code: params.course_code,
      term:        params.term ?? undefined,
    });

    const verifiedRecords = {
      intent,
      params,
      feasibility_status: found.length > 0 ? "feasible" : "infeasible",
      sections: found,
      summaries: found.map(formatSectionSummary),
      unresolved: found.length === 0
        ? [`No sections found for ${params.course_code}${params.term ? ` in ${params.term}` : ""} in the pilot dataset.`]
        : [],
      sources_used: [scheduleFile],
    };

    const answer = formatListSectionsAnswer(params, found, scheduleFile);
    return { intent, params, answer, verifiedRecords };
  }

  // ── check_conflict ─────────────────────────────────────────────────────────
  if (intent === "check_conflict") {
    const result = checkConflict(sections, params.crnA, params.crnB);
    const verifiedRecords = { intent, params, ...result, sources_used: [scheduleFile] };

    const answer = [
      `Conflict check: CRN ${params.crnA} vs CRN ${params.crnB}`,
      ``,
      `Status: ${result.status}`,
      result.detail,
      ``,
      `Source: ${scheduleFile}`,
      ``,
      `⚠️ PILOT DATA — Results require validation before use in advising or registration.`,
    ].join("\n");

    return { intent, params, answer, verifiedRecords };
  }

  // ── find_alternates ────────────────────────────────────────────────────────
  if (intent === "find_alternates" && params.conflictedCrn) {
    const candidates = findSections(sections, {
      course_code: params.course_code,
      term: params.term ?? undefined,
    });
    const blockerCrn = candidates.find((s) => s.crn !== params.conflictedCrn)?.crn;

    if (blockerCrn) {
      const result = findAlternates(sections, params.conflictedCrn, blockerCrn);
      const verifiedRecords = {
        intent, params, ...result,
        alternateSummaries: result.alternates.map(formatSectionSummary),
        sources_used: [scheduleFile],
      };

      const altLines = result.alternates.length > 0
        ? result.alternates.map(formatSectionSummary).map((l) => `  • ${l}`).join("\n")
        : "  No conflict-free alternates found in the pilot dataset.";

      const answer = [
        `Alternate sections for ${params.course_code} (avoiding CRN ${params.conflictedCrn}):`,
        ``,
        altLines,
        ``,
        result.detail,
        `Source: ${scheduleFile}`,
        ``,
        `⚠️ PILOT DATA — Results require validation before use in advising or registration.`,
      ].join("\n");

      return { intent, params, answer, verifiedRecords };
    }
  }

  // Intent detected but insufficient params — return null so Bedrock handles it
  return null;
};
