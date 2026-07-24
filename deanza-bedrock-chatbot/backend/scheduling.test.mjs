/**
 * scheduling.test.mjs
 *
 * Automated tests for the deterministic scheduling engine.
 * Uses Node.js built-in test runner (node:test + node:assert).
 * Run with:  node --test scheduling.test.mjs
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseTime,
  extractTerm,
  extractCourseCode,
  buildKnownCourseCodes,
  parseIntent,
  timesConflict,
  findSections,
  checkConflict,
  findAlternates,
  completeSchedule,
  formatListSectionsAnswer,
  runDeterministicEngine,
} from "./scheduling.mjs";

// ─────────────────────────────────────────────────────────────────────────────
// Fixtures
// ─────────────────────────────────────────────────────────────────────────────

// The two real ACCT 1A sections provided by the school
const ACCT1A_REAL = [
  {
    crn: "00018",
    section: "06Y",
    course_code: "ACCT 1A",
    title: "Financial Accounting",
    units: 5,
    modality: "hybrid",
    days: ["Tue", "Thu"],
    start_time: "12:30",
    end_time: "14:20",
    term: "Fall 2026",
  },
  {
    crn: "24001",
    section: "03DY",
    course_code: "ACCT 1A",
    title: "Financial Accounting",
    units: 5,
    modality: "hybrid",
    days: ["Mon", "Wed"],
    start_time: "10:30",
    end_time: "12:20",
    term: "Fall 2026",
  },
];

// Conflict/alternate/complete test fixtures (isolated to test file)
const EXTRA_SECTIONS = [
  {
    crn: "ASYNC01",
    course_code: "ACCT 1A",
    title: "Financial Accounting",
    modality: "async_online",
    days: [],
    start_time: null,
    end_time: null,
    term: "Fall 2026",
  },
  {
    crn: "TBA01",
    course_code: "ACCT 1A",
    title: "Financial Accounting",
    modality: "tba",
    days: ["TBA"],
    start_time: "TBA",
    end_time: "TBA",
    term: "Fall 2026",
  },
  // Overlapping with 00018 on Tue/Thu
  {
    crn: "OVERLAP01",
    course_code: "ACCT 1B",
    title: "Managerial Accounting",
    modality: "face_to_face",
    days: ["Tue", "Thu"],
    start_time: "13:00",
    end_time: "15:00",
    term: "Fall 2026",
  },
  // Non-overlapping with 00018 on Tue/Thu
  {
    crn: "NOLAP01",
    course_code: "ACCT 1B",
    title: "Managerial Accounting",
    modality: "face_to_face",
    days: ["Tue", "Thu"],
    start_time: "10:00",
    end_time: "12:00",
    term: "Fall 2026",
  },
];

const ALL_SECTIONS     = [...ACCT1A_REAL, ...EXTRA_SECTIONS];
const REAL_ONLY        = [...ACCT1A_REAL];  // no extra fixtures — production-like
const KNOWN_CODES      = buildKnownCourseCodes(ALL_SECTIONS);
const KNOWN_CODES_REAL = buildKnownCourseCodes(REAL_ONLY);

const SOURCE_FILES = {
  sectionSchedule: "deanza_2026_27_pilot_section_schedule.json",
};

const PILOT_DATA = {
  sectionSchedule: { sections: REAL_ONLY },
};

// ─────────────────────────────────────────────────────────────────────────────
// 1. parseTime
// ─────────────────────────────────────────────────────────────────────────────
describe("parseTime", () => {
  it("parses a valid HH:MM string", () => {
    assert.equal(parseTime("08:30"), 510);
    assert.equal(parseTime("12:00"), 720);
    assert.equal(parseTime("00:00"), 0);
  });

  it('returns null for "TBA"', () => {
    assert.equal(parseTime("TBA"), null);
    assert.equal(parseTime("tba"), null);
  });

  it("returns null for null / undefined / non-string", () => {
    assert.equal(parseTime(null), null);
    assert.equal(parseTime(undefined), null);
    assert.equal(parseTime(123), null);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. extractTerm
// ─────────────────────────────────────────────────────────────────────────────
describe("extractTerm", () => {
  it("extracts Fall 2026 from the exact deployed request", () => {
    const text = "Using only the pilot scheduling data, list all available Fall 2026 ACCT 1A sections. Include CRN, section, days, times, modality, and the exact source filename.";
    assert.equal(extractTerm(text), "Fall 2026");
  });

  it("extracts Spring 2027", () => {
    assert.equal(extractTerm("Show Spring 2027 CIS 22A sections"), "Spring 2027");
  });

  it("returns null when no term is present", () => {
    assert.equal(extractTerm("list ACCT 1A sections"), null);
  });

  it("is case-insensitive", () => {
    assert.equal(extractTerm("FALL 2026 sections"), "Fall 2026");
    assert.equal(extractTerm("fall 2026 sections"), "Fall 2026");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. extractCourseCode — critical regression: FALL must not match as a subject
// ─────────────────────────────────────────────────────────────────────────────
describe("extractCourseCode", () => {
  it("extracts ACCT 1A from the exact deployed request", () => {
    const text = "Using only the pilot scheduling data, list all available Fall 2026 ACCT 1A sections. Include CRN, section, days, times, modality, and the exact source filename.";
    const code = extractCourseCode(text, KNOWN_CODES_REAL);
    assert.equal(code, "ACCT 1A");
  });

  it("does NOT extract FALL 2026 as a course code", () => {
    const text = "List Fall 2026 ACCT 1A sections";
    const code = extractCourseCode(text, KNOWN_CODES_REAL);
    assert.notEqual(code, "FALL 2026");
    assert.equal(code, "ACCT 1A");
  });

  it("returns null when the course is not in the known codes list", () => {
    const code = extractCourseCode("Show CHEM 99Z sections", KNOWN_CODES_REAL);
    assert.equal(code, null);
  });

  it("is case-insensitive for the input text", () => {
    const code = extractCourseCode("list acct 1a sections", KNOWN_CODES_REAL);
    assert.equal(code, "ACCT 1A");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. parseIntent — full parser integration
// ─────────────────────────────────────────────────────────────────────────────
describe("parseIntent — exact deployed request", () => {
  const DEPLOYED_REQUEST = "Using only the pilot scheduling data, list all available Fall 2026 ACCT 1A sections. Include CRN, section, days, times, modality, and the exact source filename.";

  it("returns list_sections intent", () => {
    const result = parseIntent(DEPLOYED_REQUEST, REAL_ONLY);
    assert.ok(result, "should detect an intent");
    assert.equal(result.intent, "list_sections");
  });

  it("parses course_code as ACCT 1A (not FALL 2026)", () => {
    const result = parseIntent(DEPLOYED_REQUEST, REAL_ONLY);
    assert.equal(result.params.course_code, "ACCT 1A");
  });

  it("parses term as Fall 2026", () => {
    const result = parseIntent(DEPLOYED_REQUEST, REAL_ONLY);
    assert.equal(result.params.term, "Fall 2026");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. findSections — regression: only real CRNs returned
// ─────────────────────────────────────────────────────────────────────────────
describe("findSections — real pilot data", () => {
  it("returns exactly CRNs 00018 and 24001 for ACCT 1A Fall 2026", () => {
    const result = findSections(REAL_ONLY, { course_code: "ACCT 1A", term: "Fall 2026" });
    const crns   = result.map((s) => s.crn).sort();
    assert.deepEqual(crns, ["00018", "24001"]);
  });

  it("does NOT return CRN 99999", () => {
    const result = findSections(REAL_ONLY, { course_code: "ACCT 1A", term: "Fall 2026" });
    assert.ok(!result.map((s) => s.crn).includes("99999"));
  });

  it("does NOT return CRN 10101, 10102, or 10103", () => {
    const result = findSections(REAL_ONLY, { course_code: "ACCT 1A", term: "Fall 2026" });
    const crns   = result.map((s) => s.crn);
    for (const banned of ["10101", "10102", "10103"]) {
      assert.ok(!crns.includes(banned), `${banned} must not appear`);
    }
  });

  it("filters by modality when provided", () => {
    const result = findSections(ALL_SECTIONS, { course_code: "ACCT 1A", term: "Fall 2026", modality: "hybrid" });
    assert.deepEqual(result.map((s) => s.crn).sort(), ["00018", "24001"]);
  });

  it("returns empty array for a course not in the data", () => {
    assert.equal(findSections(REAL_ONLY, { course_code: "ACCT 99Z", term: "Fall 2026" }).length, 0);
  });

  it("returns empty array for a term not in the data", () => {
    assert.equal(findSections(REAL_ONLY, { course_code: "ACCT 1A", term: "Spring 2025" }).length, 0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 6. timesConflict
// ─────────────────────────────────────────────────────────────────────────────
describe("timesConflict", () => {
  it("async_online sections never conflict", () => {
    const async1 = ALL_SECTIONS.find((s) => s.crn === "ASYNC01");
    const hybrid = ALL_SECTIONS.find((s) => s.crn === "00018");
    assert.equal(timesConflict(async1, hybrid), "no_conflict");
    assert.equal(timesConflict(hybrid, async1), "no_conflict");
  });

  it("TBA section with days:['TBA'] — no real shared days → no_conflict", () => {
    const tba    = ALL_SECTIONS.find((s) => s.crn === "TBA01");
    const hybrid = ALL_SECTIONS.find((s) => s.crn === "00018");
    assert.equal(timesConflict(tba, hybrid), "no_conflict");
  });

  it("TBA modality with real shared days returns unknown", () => {
    const tbaRealDays = {
      crn: "TBAREALDAYS", course_code: "ACCT 1A", modality: "tba",
      days: ["Tue", "Thu"], start_time: "TBA", end_time: "TBA", term: "Fall 2026",
    };
    assert.equal(timesConflict(tbaRealDays, ALL_SECTIONS.find((s) => s.crn === "00018")), "unknown");
  });

  it("sections on different days never conflict", () => {
    assert.equal(
      timesConflict(
        ALL_SECTIONS.find((s) => s.crn === "24001"),   // Mon/Wed
        ALL_SECTIONS.find((s) => s.crn === "00018"),   // Tue/Thu
      ),
      "no_conflict",
    );
  });

  it("overlapping meetings on the same day return conflict", () => {
    const base    = ALL_SECTIONS.find((s) => s.crn === "00018");      // Tue/Thu 12:30–14:20
    const overlap = ALL_SECTIONS.find((s) => s.crn === "OVERLAP01");  // Tue/Thu 13:00–15:00
    assert.equal(timesConflict(base, overlap), "conflict");
    assert.equal(timesConflict(overlap, base), "conflict");  // commutative
  });

  it("back-to-back (adjacent) meetings do not conflict", () => {
    assert.equal(
      timesConflict(
        ALL_SECTIONS.find((s) => s.crn === "NOLAP01"),  // Tue/Thu 10:00–12:00
        ALL_SECTIONS.find((s) => s.crn === "00018"),    // Tue/Thu 12:30–14:20
      ),
      "no_conflict",
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 7. checkConflict
// ─────────────────────────────────────────────────────────────────────────────
describe("checkConflict", () => {
  it("returns crn_not_found when a CRN is absent", () => {
    assert.equal(checkConflict(ALL_SECTIONS, "00018", "DOES_NOT_EXIST").status, "crn_not_found");
  });

  it("returns no_conflict for 00018 vs 24001 (different days)", () => {
    assert.equal(checkConflict(ALL_SECTIONS, "00018", "24001").status, "no_conflict");
  });

  it("returns conflict for 00018 vs OVERLAP01", () => {
    assert.equal(checkConflict(ALL_SECTIONS, "00018", "OVERLAP01").status, "conflict");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 8. findAlternates
// ─────────────────────────────────────────────────────────────────────────────
describe("findAlternates", () => {
  it("returns 24001 as an alternate when 00018 conflicts with OVERLAP01", () => {
    const result = findAlternates(ALL_SECTIONS, "00018", "OVERLAP01");
    assert.ok(result.alternates.map((s) => s.crn).includes("24001"));
    assert.ok(!result.alternates.map((s) => s.crn).includes("00018"));
  });

  it("marks unavailable when CRN is missing", () => {
    assert.equal(findAlternates(ALL_SECTIONS, "MISSING", "OVERLAP01").unavailable, true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 9. completeSchedule
// ─────────────────────────────────────────────────────────────────────────────
describe("completeSchedule", () => {
  it("places a course with no conflict against fixed sections", () => {
    const result = completeSchedule(ALL_SECTIONS, ["00018"], ["ACCT 1B"], "Fall 2026");
    assert.equal(result.feasibility_status, "feasible");
    assert.equal(result.selected[0].crn, "NOLAP01");
  });

  it("marks unresolved when all options conflict", () => {
    const limited = ALL_SECTIONS.filter((s) => s.crn !== "NOLAP01");
    assert.ok(completeSchedule(limited, ["00018"], ["ACCT 1B"], "Fall 2026").unresolved.includes("ACCT 1B"));
  });

  it("marks unresolved when course is not in data", () => {
    const result = completeSchedule(ALL_SECTIONS, [], ["CHEM 99Z"], "Fall 2026");
    assert.equal(result.feasibility_status, "infeasible");
    assert.ok(result.unresolved.includes("CHEM 99Z"));
  });

  it("returns fixed records alongside newly selected ones", () => {
    const result = completeSchedule(ALL_SECTIONS, ["24001"], [], "Fall 2026");
    assert.equal(result.fixed[0].crn, "24001");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 10. formatListSectionsAnswer
// ─────────────────────────────────────────────────────────────────────────────
describe("formatListSectionsAnswer", () => {
  it("includes both real CRNs and the source filename", () => {
    const answer = formatListSectionsAnswer(
      { course_code: "ACCT 1A", term: "Fall 2026" },
      REAL_ONLY,
      "deanza_2026_27_pilot_section_schedule.json",
    );
    assert.ok(answer.includes("00018"),  "must include CRN 00018");
    assert.ok(answer.includes("24001"),  "must include CRN 24001");
    assert.ok(answer.includes("deanza_2026_27_pilot_section_schedule.json"), "must cite source file");
    assert.ok(answer.includes("PILOT DATA"), "must include pilot data disclaimer");
  });

  it("does NOT contain banned synthetic CRNs", () => {
    const answer = formatListSectionsAnswer(
      { course_code: "ACCT 1A", term: "Fall 2026" },
      REAL_ONLY,
      "deanza_2026_27_pilot_section_schedule.json",
    );
    for (const banned of ["10101", "10102", "10103", "99999"]) {
      assert.ok(!answer.includes(banned), `banned CRN ${banned} must not appear in answer`);
    }
  });

  it("returns a zero-results message when no sections are found", () => {
    const answer = formatListSectionsAnswer(
      { course_code: "CHEM 99Z", term: "Fall 2026" },
      [],
      "deanza_2026_27_pilot_section_schedule.json",
    );
    assert.ok(answer.includes("No verified sections were found"));
    assert.ok(!answer.includes("CRN"));
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 11. runDeterministicEngine — integration tests (Lambda routing)
// ─────────────────────────────────────────────────────────────────────────────
describe("runDeterministicEngine — integration", () => {
  const DEPLOYED_REQUEST =
    "Using only the pilot scheduling data, list all available Fall 2026 ACCT 1A sections. " +
    "Include CRN, section, days, times, modality, and the exact source filename.";

  it("detects list_sections intent for the exact deployed request", () => {
    const result = runDeterministicEngine(DEPLOYED_REQUEST, PILOT_DATA, SOURCE_FILES);
    assert.ok(result, "engine should return a result");
    assert.equal(result.intent, "list_sections");
  });

  it("verifiedRecords.params.course_code is ACCT 1A", () => {
    const result = runDeterministicEngine(DEPLOYED_REQUEST, PILOT_DATA, SOURCE_FILES);
    assert.equal(result.verifiedRecords.params.course_code, "ACCT 1A");
  });

  it("verifiedRecords.params.term is Fall 2026", () => {
    const result = runDeterministicEngine(DEPLOYED_REQUEST, PILOT_DATA, SOURCE_FILES);
    assert.equal(result.verifiedRecords.params.term, "Fall 2026");
  });

  it("verifiedRecords.sections contains exactly two records", () => {
    const result = runDeterministicEngine(DEPLOYED_REQUEST, PILOT_DATA, SOURCE_FILES);
    assert.equal(result.verifiedRecords.sections.length, 2);
  });

  it("verifiedRecords.sections contains only CRNs 00018 and 24001", () => {
    const result = runDeterministicEngine(DEPLOYED_REQUEST, PILOT_DATA, SOURCE_FILES);
    const crns   = result.verifiedRecords.sections.map((s) => s.crn).sort();
    assert.deepEqual(crns, ["00018", "24001"]);
  });

  it("answer excludes banned synthetic CRNs 10101, 10102, 10103, 99999", () => {
    const result = runDeterministicEngine(DEPLOYED_REQUEST, PILOT_DATA, SOURCE_FILES);
    for (const banned of ["10101", "10102", "10103", "99999"]) {
      assert.ok(!result.answer.includes(banned), `banned CRN ${banned} must not appear in answer`);
    }
  });

  it("answer and verifiedRecords contain identical CRN sets", () => {
    const result = runDeterministicEngine(DEPLOYED_REQUEST, PILOT_DATA, SOURCE_FILES);
    const crnInRecords = result.verifiedRecords.sections.map((s) => s.crn).sort();
    for (const crn of crnInRecords) {
      assert.ok(result.answer.includes(crn), `CRN ${crn} must appear in answer`);
    }
  });

  it("zero-results request returns a result with empty sections array (Bedrock not called)", () => {
    // Pilot data has sections but none for the requested term — engine still fires
    // because ACCT 1A is a known code, but findSections returns 0 matches.
    const wrongTermPilot = {
      sectionSchedule: {
        sections: REAL_ONLY.map((s) => ({ ...s, term: "Spring 2027" })),
      },
    };
    const result = runDeterministicEngine(DEPLOYED_REQUEST, wrongTermPilot, SOURCE_FILES);
    // Intent is detected (ACCT 1A is still a known code) — engine fires, Bedrock bypassed
    assert.ok(result, "engine must return a result even with zero matching records");
    assert.equal(result.verifiedRecords.sections.length, 0);
    assert.ok(result.answer.includes("No verified sections were found"));
  });

  it("returns null for a general institutional question (Bedrock should handle it)", () => {
    const generalQ = "What was the Spring 2025 unduplicated headcount at De Anza?";
    const result   = runDeterministicEngine(generalQ, PILOT_DATA, SOURCE_FILES);
    assert.equal(result, null, "general questions must return null so Bedrock handles them");
  });
});
