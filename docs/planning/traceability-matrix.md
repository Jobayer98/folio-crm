# Traceability matrix

Status: Approved 2026-12-05 (D41), design program Phase 7. Criteria, test and chore columns are derived by script from the module criteria files and the chore lines in [prompt.md](../prompt.md), then reviewed; objective and parent columns are maintained by hand. Re-check with `pnpm docs:check` after any specification or chore change.
Purpose: show, for every MVP requirement, why it exists (objective), how it is proven (acceptance criteria and tests) and when it is built (chore), and expose anything that breaks the chain.
Depends on: [vision](../product/vision.md) (`OBJ-*`), [requirements](../requirements.md) (`R*`), [scope](../product/scope.md) (`CAP-*`), [module specifications](../modules/README.md) (`REQ-*`, `AC-*`, `TC-*`), [revised roadmap](../MVP-IMPLEMENTATION-PLAN.md) (chores), [testing](../testing.md#traceability) (how tests carry IDs).
Authoritative for: the links between these IDs. Each ID is defined in its own document.

## In plain terms

Every feature traces back to a business objective and forward to the tests that prove it and the chore that builds it. The chain is: **objective → product requirement → module requirement → acceptance criteria → chore → test cases**. The checks at the end confirm there are no orphans: no requirement without tests, no chore without a reason, no feature without an objective. One small gap was found: account sign-in (R01) was never tied to an objective. It now traces to OBJ-05 (D41). Building the matrix also corrected the chore list: every acceptance criterion now belongs to exactly one chore (§5).

## 1. Objectives to product requirements

| Objective | Product requirements | MVP capabilities |
|---|---|---|
| OBJ-01 No enquiry is lost | R03, R05 | CAP-004, CAP-009 |
| OBJ-02 Qualified leads become customers in one step | R04, R06 | CAP-006–CAP-008, CAP-010 |
| OBJ-03 Follow-ups happen on time | R09, R10, R11 | CAP-014–CAP-017 |
| OBJ-04 Managers see pipeline and results | R07, R08, R12, R13 | CAP-011–CAP-013, CAP-018–CAP-020 |
| OBJ-05 Data is private and its history is kept | R01 (D41), R02, R03, R14 | CAP-001–CAP-005, CAP-032 (before real customers) |
| OBJ-06 Cheap, reliable operation | R15 | CAP-021–CAP-023 |

## 2. Module requirements to criteria, chores and tests

**Chore** lists every chore whose owned criteria verify the requirement, plus chores that build part of it without owning a criterion (audit entries written by each mutating chore, for example). A criterion is owned by the first chore in which everything it tests exists ([prompt.md](../prompt.md#how-to-read-the-chore-lines)).

### Identity

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-IDN-001 | R01 | OBJ-05 | AC-IDN-001–002 | M02 (built) | TC-IDN-001–002 |
| REQ-IDN-002 | R01 | OBJ-05 | AC-IDN-003 | M02 (built) | TC-IDN-003 |
| REQ-IDN-003 | R01 | OBJ-05 | AC-IDN-004, AC-IDN-010 | M02 (built) | TC-IDN-004, TC-IDN-010 |
| REQ-IDN-004 | R01 | OBJ-05 | AC-IDN-005 | M02 (built) | TC-IDN-005 |
| REQ-IDN-005 | R01 | OBJ-05 | None: accepted retrospectively (D41); exercised by the M02 session suite | M02 (built) | Existing M02 suite |
| REQ-IDN-006 | R01 | OBJ-05 | None: accepted retrospectively (D41); exercised by the M02 session suite | M02 (built) | Existing M02 suite |
| REQ-IDN-007 | R01 | OBJ-05 | AC-IDN-006 | M02 (built) | TC-IDN-006 |
| REQ-IDN-008 | R01 | OBJ-05 | AC-IDN-007 | M02 (built) | TC-IDN-007 |
| REQ-IDN-009 | R01 | OBJ-05 | AC-IDN-008 | M02 (built) | TC-IDN-008 |
| REQ-IDN-010 | R01 | OBJ-05 | AC-IDN-009 | M02 (built) | TC-IDN-009 |
| REQ-IDN-011 | R01 | OBJ-05 | Planned in the chore | M03-C03 | — |
| REQ-IDN-012 | R01 | OBJ-05 | Planned in the chore | M03-C04 | — |
| REQ-IDN-013 | R01 | OBJ-05 | Planned in the chore | M07-C03 | — |

### Tenancy

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-TEN-001 | R02 | OBJ-05 | AC-TEN-001–008, AC-TEN-049, AC-TEN-051–052 | M03-C01, C04 | TC-TEN-003, TC-TEN-008–009 |
| REQ-TEN-002 | R02 | OBJ-05 | AC-TEN-009–010 | M03-C01 | TC-TEN-003, TC-TEN-009 |
| REQ-TEN-003 | R02 | OBJ-05 | AC-TEN-011–013, AC-TEN-052 | M03-C01 | TC-TEN-001, TC-TEN-003, TC-TEN-008 |
| REQ-TEN-004 | R02 | OBJ-05 | AC-TEN-012 | M03-C01; M05-C02 | TC-TEN-003 |
| REQ-TEN-005 | R02 | OBJ-05 | AC-TEN-032, AC-TEN-034–037, AC-TEN-040, AC-TEN-049 | M03-C04 | TC-TEN-003, TC-TEN-006 |
| REQ-TEN-006 | R02 | OBJ-05 | AC-TEN-037–039 | M03-C04 | TC-TEN-006 |
| REQ-TEN-007 | R02 | OBJ-05 | AC-TEN-031, AC-TEN-033, AC-TEN-039, AC-TEN-041 | M03-C04 | TC-TEN-006 |
| REQ-TEN-008 | R02, R03 | OBJ-01, OBJ-05 | AC-TEN-021, AC-TEN-025–030 | M03-C02, C03 | TC-TEN-001, TC-TEN-004–005, TC-TEN-007 |
| REQ-TEN-009 | R02 | OBJ-05 | AC-TEN-021, AC-TEN-026, AC-TEN-028, AC-TEN-042–043 | M03-C02, C03, C04 | TC-TEN-001, TC-TEN-004–006 |
| REQ-TEN-010 | R03 | OBJ-01, OBJ-05 | AC-TEN-021, AC-TEN-024, AC-TEN-044–047, AC-TEN-051 | M03-C02, C04 | TC-TEN-004, TC-TEN-007, TC-TEN-009 |
| REQ-TEN-011 | R03 | OBJ-01, OBJ-05 | AC-TEN-014–015, AC-TEN-051 | M03-C03, C04 | TC-TEN-008–009 |
| REQ-TEN-012 | R03 | OBJ-01, OBJ-05 | AC-TEN-016–017, AC-TEN-019–020, AC-TEN-022–023, AC-TEN-050, AC-TEN-057 | M03-C02, C03 | TC-TEN-001, TC-TEN-004, TC-TEN-008 |
| REQ-TEN-013 | R03 | OBJ-01, OBJ-05 | AC-TEN-018 | M03-C03 | TC-TEN-002 |
| REQ-TEN-014 | R14 | OBJ-05 | AC-TEN-048 | M03-C03 | TC-TEN-010 |
| REQ-TEN-015 | CAP-032 | OBJ-05 (G3) | AC-TEN-053–056 | M11-C01 | TC-TEN-001, TC-TEN-006 |

### Audit

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-AUD-001 | R14 | OBJ-05 | AC-AUD-001–003 | M03-C03 | TC-AUD-001 |
| REQ-AUD-002 | R14 | OBJ-05 | AC-AUD-001, AC-AUD-006–007 | M03-C03 | TC-AUD-001, TC-AUD-003 |
| REQ-AUD-003 | R14 | OBJ-05 | AC-AUD-004–005 | M03-C03 | TC-AUD-002 |
| REQ-AUD-004 | R14 | OBJ-05 | AC-AUD-009–012 | M09-C01 | TC-AUD-004 |
| REQ-AUD-005 | R14 | OBJ-05 | AC-AUD-008 | M03-C03 | TC-AUD-001 |

### Platform

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-PLT-001 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-001 | M03-C02 | TC-PLT-001 |
| REQ-PLT-002 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-002–004 | M03-C02 | TC-PLT-001–002 |
| REQ-PLT-003 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-013–014 | M03-C03 | TC-PLT-006 |
| REQ-PLT-004 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-007–010 | M03-C01 | TC-PLT-004 |
| REQ-PLT-005 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-011–012 | M03-C01 | TC-PLT-005 |
| REQ-PLT-006 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-003, AC-PLT-005–006 | M03-C01, C02, C04 | TC-PLT-002–003 |
| REQ-PLT-010 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-015–023 | M05-C04; M07-C01 | TC-PLT-007–008 |
| REQ-PLT-011 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-024–025 | M07-C03 | TC-PLT-009 |
| REQ-PLT-012 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-026 | M07-C05 | TC-PLT-010 |
| REQ-PLT-013 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-027–034 | M11-C02 | TC-PLT-012 |
| REQ-PLT-014 | Supporting | Supporting (OBJ-05, OBJ-06) | Elsewhere: AC-ANL-003–006, AC-ANL-012 | M08-C01 | See criteria |

### Customers

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-CUS-001 | R04 | OBJ-02 | AC-CUS-001–002, AC-CUS-006–007, AC-CUS-026, AC-CUS-031 | M04-C01, C02, C04 | TC-CUS-001, TC-CUS-006–007 |
| REQ-CUS-002 | R04 | OBJ-02 | AC-CUS-003–005, AC-CUS-007, AC-CUS-011–013, AC-CUS-026, AC-CUS-031 | M04-C01, C02, C04 | TC-CUS-001, TC-CUS-003–004, TC-CUS-006–007 |
| REQ-CUS-003 | R04 | OBJ-02 | AC-CUS-008–009 | M04-C02 | TC-CUS-002 |
| REQ-CUS-004 | R03 | OBJ-01, OBJ-05 | AC-CUS-016–018, AC-CUS-031 | M04-C01, C02 | TC-CUS-003, TC-CUS-006 |
| REQ-CUS-005 | R04 | OBJ-02 | AC-CUS-018–021, AC-CUS-031 | M04-C01, C02, C04 | TC-CUS-001–003, TC-CUS-005–006 |
| REQ-CUS-006 | R04 | OBJ-02 | AC-CUS-019, AC-CUS-022–023 | M04-C04 | TC-CUS-005 |
| REQ-CUS-007 | R12 | OBJ-04 | AC-CUS-010, AC-CUS-014–015, AC-CUS-024–025, AC-CUS-027–028, AC-CUS-032 | M04-C01, C02, C04 | TC-CUS-003, TC-CUS-006–007 |
| REQ-CUS-008 | R14 | OBJ-05 | AC-CUS-029–030 | M04-C01, C02 | TC-CUS-008 |
| REQ-CUS-009 | R06 | OBJ-02 | Elsewhere: AC-LEA-022–025 | M05-C03 | See criteria |

### Leads

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-LEA-001 | R05 | OBJ-01 | AC-LEA-001–006, AC-LEA-031, AC-LEA-034 | M04-C03, C04; M05-C03 | TC-LEA-002–005, TC-LEA-007–008 |
| REQ-LEA-002 | R05 | OBJ-01 | AC-LEA-007, AC-LEA-013, AC-LEA-015, AC-LEA-034 | M04-C03; M05-C03 | TC-LEA-002, TC-LEA-004, TC-LEA-007 |
| REQ-LEA-003 | R05 | OBJ-01 | AC-LEA-011–012, AC-LEA-014–015, AC-LEA-033–034 | M04-C03; M05-C03 | TC-LEA-003–004, TC-LEA-007 |
| REQ-LEA-004 | R05 | OBJ-01 | AC-LEA-008–010, AC-LEA-015, AC-LEA-031, AC-LEA-034 | M04-C03; M05-C03 | TC-LEA-001–002, TC-LEA-004, TC-LEA-007–008 |
| REQ-LEA-005 | R05 | OBJ-01 | AC-LEA-013, AC-LEA-015, AC-LEA-017, AC-LEA-034 | M04-C03; M05-C03 | TC-LEA-002, TC-LEA-004, TC-LEA-007 |
| REQ-LEA-006 | R04 (W8) | OBJ-02 | AC-LEA-004, AC-LEA-015–016 | M04-C04; M05-C03 | TC-LEA-004–005 |
| REQ-LEA-007 | R12 | OBJ-04 | AC-LEA-015, AC-LEA-017–018 | M04-C03, C04; M05-C03 | TC-LEA-002, TC-LEA-004, TC-LEA-007 |
| REQ-LEA-008 | R06 | OBJ-02 | AC-LEA-015, AC-LEA-019–030, AC-LEA-034–035 | M05-C03 | TC-LEA-004, TC-LEA-006–007 |
| REQ-LEA-009 | R14 | OBJ-05 | AC-LEA-032 | M04-C03; M05-C03 | TC-LEA-002 |
| REQ-LEA-010 | R09 | OBJ-03 | Elsewhere: AC-ENG-008 | M06-C02 | TC-ENG-002 (`timeline.test.mjs`) |

### Sales

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-SAL-001 | R07 | OBJ-04 | AC-SAL-001–002, AC-SAL-005, AC-SAL-008, AC-SAL-041–042 | M05-C01, C05 | TC-SAL-001, TC-SAL-007–008 |
| REQ-SAL-002 | R07 | OBJ-04 | AC-SAL-003–006, AC-SAL-008–009, AC-SAL-042–043, AC-SAL-045–046, AC-SAL-050 | M05-C01, C02, C04, C05 | TC-SAL-001, TC-SAL-005, TC-SAL-007, TC-SAL-009 |
| REQ-SAL-003 | R07 | OBJ-04 | AC-SAL-005, AC-SAL-007, AC-SAL-042, AC-SAL-046 | M05-C01, C02, C04, C05 | TC-SAL-001, TC-SAL-007, TC-SAL-009 |
| REQ-SAL-004 | R08 | OBJ-04 | AC-SAL-010–014, AC-SAL-016, AC-SAL-035, AC-SAL-039, AC-SAL-042, AC-SAL-044, AC-SAL-051 | M05-C02, C04, C05 | TC-SAL-002–003, TC-SAL-005, TC-SAL-007–008 |
| REQ-SAL-005 | R08 | OBJ-04 | AC-SAL-017–019, AC-SAL-035, AC-SAL-042 | M05-C02, C05 | TC-SAL-003, TC-SAL-005, TC-SAL-007 |
| REQ-SAL-006 | R08 | OBJ-04 | AC-SAL-020–024, AC-SAL-035–037, AC-SAL-042, AC-SAL-044 | M05-C04, C05 | TC-SAL-003–005, TC-SAL-007–008 |
| REQ-SAL-007 | R08 | OBJ-04 | AC-SAL-025–026, AC-SAL-028, AC-SAL-035, AC-SAL-042, AC-SAL-044 | M05-C04, C05 | TC-SAL-003, TC-SAL-005, TC-SAL-007 |
| REQ-SAL-008 | R08 | OBJ-04 | AC-SAL-010, AC-SAL-029, AC-SAL-034, AC-SAL-047–049 | M05-C02, C04, C05 | TC-SAL-002–003, TC-SAL-007, TC-SAL-009 |
| REQ-SAL-009 | R11 | OBJ-03 | AC-SAL-030–031 | M05-C04 | TC-SAL-006 |
| REQ-SAL-010 | R06 | OBJ-02 | AC-SAL-032–033, AC-SAL-051 | M05-C03 | TC-SAL-002 |
| REQ-SAL-011 | R02 | OBJ-05 | AC-SAL-015 | M05-C02 | TC-SAL-002 |
| REQ-SAL-012 | R08, R12 | OBJ-04 | AC-SAL-027, AC-SAL-038, AC-SAL-040, AC-SAL-050 | M05-C05 | TC-SAL-005, TC-SAL-008 |
| REQ-SAL-013 | R14 | OBJ-05 | AC-SAL-029 | M05-C01, C02, C03, C04, C05 | TC-SAL-003 |

### Engagement

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-ENG-001 | R09 | OBJ-03 | AC-ENG-001–005, AC-ENG-036, AC-ENG-038 | M06-C01, C04; M07-C02 | TC-ENG-001, TC-ENG-007–008 |
| REQ-ENG-002 | R09 | OBJ-03 | AC-ENG-006–007, AC-ENG-038 | M06-C01, C04 | TC-ENG-001, TC-ENG-007 |
| REQ-ENG-003 | R09 | OBJ-03 | AC-ENG-008–013 | M06-C02 | TC-ENG-002, TC-ENG-007 |
| REQ-ENG-004 | R10 | OBJ-03 | AC-ENG-014–017, AC-ENG-036, AC-ENG-038 | M06-C03, C04; M07-C02 | TC-ENG-003, TC-ENG-007–008 |
| REQ-ENG-005 | R10 | OBJ-03 | AC-ENG-016–017, AC-ENG-019–021, AC-ENG-038 | M06-C03, C04 | TC-ENG-003, TC-ENG-007 |
| REQ-ENG-006 | R10 | OBJ-03 | AC-ENG-018, AC-ENG-022 | M06-C03 | TC-ENG-003, TC-ENG-008 |
| REQ-ENG-007 | R11 | OBJ-03 | AC-ENG-023–024, AC-ENG-026, AC-ENG-038 | M06-C04; M07-C02 | TC-ENG-004–005, TC-ENG-007 |
| REQ-ENG-008 | R11 | OBJ-03 | AC-ENG-024–031, AC-ENG-036 | M07-C02 | TC-ENG-005, TC-ENG-008 |
| REQ-ENG-009 | R11 | OBJ-03 | AC-ENG-032–035 | M07-C04 | TC-ENG-006 |
| REQ-ENG-010 | R14 | OBJ-05 | AC-ENG-037 | M06-C01 to M07-C04 | TC-ENG-001 |

### Analytics

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-ANL-001 | R12 | OBJ-04 | AC-ANL-001 | M08-C01 | TC-ANL-007 |
| REQ-ANL-002 | R12 | OBJ-04 | AC-ANL-002–009, AC-ANL-012–013, AC-ANL-035 | M08-C01, C02 | TC-ANL-001–003, TC-ANL-007–008 |
| REQ-ANL-003 | R12 | OBJ-04 | AC-ANL-014–017, AC-ANL-034–035 | M08-C02 | TC-ANL-004, TC-ANL-007–008 |
| REQ-ANL-004 | R13 | OBJ-04 | AC-ANL-018–023, AC-ANL-029–030, AC-ANL-032–033 | M08-C03, C04 | TC-ANL-005, TC-ANL-007–008 |
| REQ-ANL-005 | R13 | OBJ-04 | AC-ANL-026, AC-ANL-030–031 | M08-C04 | TC-ANL-005, TC-ANL-007 |
| REQ-ANL-006 | R13 | OBJ-04 | AC-ANL-027–030 | M08-C04 | TC-ANL-005, TC-ANL-007 |
| REQ-ANL-007 | R12, R13 | OBJ-04 | AC-ANL-010–011, AC-ANL-024–025 | M08-C01, C02, C03, C04 | TC-ANL-002, TC-ANL-005 |

## 3. Chores to requirements, criteria and tests

The reverse view, one row per chore that owns criteria. Identity criteria (AC-IDN-001–010) belong to M02, already built. Criteria in parentheses after "also" in prompt.md are not counted here.

| Chore | Module requirements | Criteria owned | Tests |
|---|---|---|---|
| M03-C01 | REQ-PLT-004–006; REQ-TEN-001–004 | AC-PLT-005, 007–012; AC-TEN-001–013, 052 (21) | TC-PLT-003–005; TC-TEN-001, 003, 008–009 |
| M03-C02 | REQ-PLT-001–002, 006; REQ-TEN-008–010, 012 | AC-PLT-001–004; AC-TEN-020–024 (9) | TC-PLT-001–002; TC-TEN-004 |
| M03-C03 | REQ-AUD-001–003, 005; REQ-PLT-003; REQ-TEN-008–009, 011–014 | AC-AUD-001–008; AC-PLT-013–014; AC-TEN-014–019, 025–030, 048, 050, 057 (25) | TC-AUD-001–003; TC-PLT-006; TC-TEN-001–002, 004–005, 007–008, 010 |
| M03-C04 | REQ-PLT-006; REQ-TEN-001, 005–007, 009–011 | AC-PLT-006; AC-TEN-031–047, 049, 051 (20) | TC-PLT-003; TC-TEN-001, 003, 006–007, 009 |
| M04-C01 | REQ-CUS-001–002, 004, 007–008 | AC-CUS-001–002, 006–007, 015, 017, 028–029 (8) | TC-CUS-001, 003, 007–008 |
| M04-C02 | REQ-CUS-001–005, 007–008 | AC-CUS-003–005, 008–014, 016, 018, 020–021, 024–025, 027, 030–031 (19) | TC-CUS-001–004, 006–008 |
| M04-C03 | REQ-LEA-001–005, 007, 009 | AC-LEA-001–003, 005–014, 017–018, 031–033 (18) | TC-LEA-001–004, 007–008 |
| M04-C04 | REQ-CUS-001–002, 005–006; REQ-LEA-001, 006 | AC-CUS-019, 022–023, 026; AC-LEA-004, 016 (6) | TC-CUS-003, 005–007; TC-LEA-003–005, 007–008 |
| M05-C01 | REQ-SAL-001–003 | AC-SAL-001–005, 008–009, 041, 045 (10) | TC-SAL-001, 008–009 |
| M05-C02 | REQ-SAL-002–005, 008, 011 | AC-SAL-006, 010–019, 039, 046–047 (14) | TC-SAL-001–003, 005, 008–009 |
| M05-C03 | REQ-LEA-001–008; REQ-SAL-010 | AC-LEA-015, 019–030, 034–035; AC-SAL-032–033, 051 (18) | TC-LEA-004, 006–007; TC-SAL-002 |
| M05-C04 | REQ-PLT-010; REQ-SAL-002–003, 006–009, 013 | AC-PLT-015; AC-SAL-007, 020–021, 025–026, 028–031, 043–044, 048–049 (15) | TC-PLT-007; TC-SAL-001, 003, 006 |
| M05-C05 | REQ-SAL-001–008, 012 | AC-SAL-022–024, 027, 034–038, 040, 042, 050 (12) | TC-SAL-004–005, 007–008 |
| M06-C01 | REQ-ENG-001–002, 010 | AC-ENG-001–007, 037 (8) | TC-ENG-001 (`apps/api/tests/activities.test.mjs`); also TC-ENG-007 for the activity operations and TC-ENG-008 for the activity part of AC-ENG-036 (`activities.test.mjs`, `activities-browser.test.mjs`, `tenancy-permissions.test.mjs`) |
| M06-C02 | REQ-ENG-003; REQ-LEA-010 | AC-ENG-008–013 (6) | TC-ENG-002 and TC-ENG-007 for `getTimeline` (`apps/api/tests/timeline.test.mjs`, including the TA-2 reads `contactIdsForCompany`, `dealIdsFor` and `convertedLeadsFor`); TC-ENG-008 for the composed timeline (`timeline-browser.test.mjs`) |
| M06-C03 | REQ-ENG-004–006 | AC-ENG-014–022 (9) | TC-ENG-003 (`tasks.test.mjs`); TC-ENG-008 for AC-ENG-022 (`tasks-browser.test.mjs`) |
| M06-C04 | REQ-ENG-001–002, 004–005, 007 | AC-ENG-023, 038 (2) | TC-ENG-004 and 007 (`reminders.test.mjs`); TC-ENG-008 for the reminder dialog and details (`reminders-browser.test.mjs`) |
| M07-C01 | REQ-PLT-010 | AC-PLT-016–023 (8) | TC-PLT-007–008 |
| M07-C02 | REQ-ENG-001, 004, 007–008 | AC-ENG-024–031, 036 (9) | TC-ENG-005, 008 |
| M07-C03 | REQ-PLT-011 | AC-PLT-024–025 (2) | TC-PLT-009 |
| M07-C04 | REQ-ENG-009 | AC-ENG-032–035 (4) | TC-ENG-006 |
| M07-C05 | REQ-PLT-012 | AC-PLT-026 (1) | TC-PLT-010 |
| M08-C01 | REQ-ANL-001–002, 007 | AC-ANL-001–013 (13) | TC-ANL-001–003, 007–008 |
| M08-C02 | REQ-ANL-002–003 | AC-ANL-014–017, 034–035 (6) | TC-ANL-004, 007–008 |
| M08-C03 | REQ-ANL-004, 007 | AC-ANL-018–025, 032–033 (10) | TC-ANL-005, 008 |
| M08-C04 | REQ-ANL-004–006 | AC-ANL-026–031 (6) | TC-ANL-005, 007 |
| M09-C01 | REQ-AUD-004 | AC-AUD-009–012 (4) | TC-AUD-004 |
| M11-C01 | REQ-TEN-015 | AC-TEN-053–056 (4) | TC-TEN-001, 006 |
| M11-C02 | REQ-PLT-013 | AC-PLT-027–034 (8) | TC-PLT-012 |

Two test cases are cited by no criterion and are assigned directly: TC-PLT-011 (query compiler and injection fixtures, REQ-PLT-014) to M08-C01, and TC-ANL-006 (EXPLAIN plans on seeded data) to M08-C04 with a re-run in M09-C04.

## 4. Chores without a module requirement

These chores exist for non-functional requirements and operations, traced to R15 and the [non-functional targets](../requirements.md#non-functional-targets) instead.

| Chore | Traces to |
|---|---|
| M03-C05 Staging skeleton | R15, D38 |
| M09-C02 Observability | R15, [observability standard](../standards/observability.md) |
| M09-C03 Concurrency, failure, E2E and leak profiling | Every module's concurrency and recovery criteria; [UI/UX performance acceptance](../ui-ux.md#performance-and-memory-acceptance) |
| M09-C04 Load test | Non-functional targets (scale, p95) |
| M10-C01 to C04 | R15, [deployment and operations](../architecture/deployment.md) |
| M11-C03 Workspace export | CAP-032, D24 G3 (only if legal review requires it) |

## 5. Checks

| Check | Result |
|---|---|
| Every module requirement has a chore | Yes (93 of 93) |
| Every module requirement has criteria | Yes, except three verified by another module's criteria (REQ-CUS-009, REQ-LEA-010, REQ-PLT-014, cited in their criteria files) and Identity's planned requirements, whose criteria are written in their chores |
| Every acceptance criterion names a test case | Yes (293 of 293) |
| Every acceptance criterion is owned by exactly one chore | Yes, after Phase 7 corrections (283 non-Identity criteria, including the five CSRF criteria added by D42; Identity's 10 belong to M02). Before: AC-PLT-006 had no chore, AC-LEA-004 had two, and eleven criteria were assigned to a chore before the behaviour they test existed (AC-CUS-013, 014, 016, 018–020, 024, 025, 027, 030 to company chore M04-C01; AC-SAL-035, AC-LEA-015, AC-ENG-036, AC-ANL-029, 030 to chores that precede part of what they check) |
| Every test case is cited by a criterion or assigned to a chore | Yes. TC-PLT-011 and TC-ANL-006 have no criterion and are assigned directly (§3) |
| Roadmap test rows match owned criteria | Yes, after adding TC-LEA-004 and 007 to M05, TC-ENG-005 to M06 and TC-ENG-008 to M07 |
| Milestone labels agree between specifications and roadmap | Yes. TC-ANL-006 was labelled M09 in the Analytics specification; it now runs in M08-C04 and again in M09-C04 (D41) |
| Every product requirement maps to an objective | Yes. R01 had none; it now maps to OBJ-05, since secure accounts are the first condition of private data (D41) |
| Every MVP capability maps to a product requirement | Yes (CAP-021–CAP-023 to R01, R02, R11 and R15) |
| Built Identity behaviour with no written criterion | REQ-IDN-005 (sign-out) and REQ-IDN-006 (current identity) are exercised by the M02 session suite but have no `AC-*`. Accepted as retrospective (D41); criteria are added only if the behaviour changes |
