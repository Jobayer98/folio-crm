# Traceability matrix

Status: Approved 2026-12-05 (D41), design program Phase 7. Criteria, test and chore columns are derived by script from the module criteria files and the chore lines in [implementation plan](../implementation-plan.md), then reviewed; objective and parent columns are maintained by hand. Re-check with `pnpm docs:check` after any specification or chore change.
Purpose: show, for every MVP requirement, why it exists (objective), how it is proven (acceptance criteria and tests) and when it is built (chore), and expose anything that breaks the chain.
Depends on: [vision](../product/vision.md) (`OBJ-*`), [requirements](../requirements.md) (`R*`), [scope](../product/scope.md) (`CAP-*`), [module specifications](../modules/README.md) (`REQ-*`, `AC-*`, `TC-*`), [revised roadmap](../implementation-plan.md) (chores), [testing](../testing.md#traceability) (how tests carry IDs).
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

**Chore** lists every chore whose owned criteria verify the requirement, plus chores that build part of it without owning a criterion (audit entries written by each mutating chore, for example). A criterion is owned by the first chore in which everything it tests exists ([implementation plan](../implementation-plan.md#how-to-read-the-chore-lines)).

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
| REQ-PLT-020 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-035–037 | M12-C01 | TC-PLT-013 |
| REQ-PLT-021 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-038 | M12-C02 | TC-PLT-014 |
| REQ-PLT-022 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-039–040 | M12-C06 | TC-PLT-015 |
| REQ-PLT-023 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-041–043 | M12-C05 | TC-PLT-016 |
| REQ-PLT-024 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-044–045 | M12-C04 | TC-PLT-017 |
| REQ-PLT-025 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-046–047 | M12-C03 | TC-PLT-018 |
| REQ-PLT-026 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-048–050 | M12-C03 | TC-PLT-019 |
| REQ-PLT-027 | Supporting | Supporting (OBJ-05, OBJ-06) | AC-PLT-051 | M12-C07 | TC-PLT-020 |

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
| REQ-LEA-011 | CAP-061 | Post-MVP (D104) | Elsewhere: AC-ACQ-006, AC-ACQ-010 | M13-C05, C07 | TC-ACQ-004–005 |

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

### Integrations (post-MVP)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-INT-001 | CAP-050 | Post-MVP (D104) | AC-INT-003 | M13-C01 | TC-INT-002 |
| REQ-INT-002 | CAP-050 | Post-MVP (D104) | AC-INT-001–002, 011 | M13-C01, C02, C03 | TC-INT-001, 007, 009 |
| REQ-INT-003 | CAP-050 | Post-MVP (D104) | AC-INT-004–006 | M13-C03 | TC-INT-002 |
| REQ-INT-004 | CAP-050 | Post-MVP (D104) | AC-INT-007, 010 | M13-C02 | TC-INT-003 |
| REQ-INT-005 | CAP-050 | Post-MVP (D104) | AC-INT-008, 014 | M13-C03 | TC-INT-005 |
| REQ-INT-006 | CAP-050 | Post-MVP (D104) | AC-INT-009, 012–013 | M13-C02, C03 | TC-INT-003–004 |
| REQ-INT-007 | CAP-050 | Post-MVP (D104) | AC-INT-016–017 | M13-C02, C03 | TC-INT-006 |
| REQ-INT-008 | CAP-050 | Post-MVP (D104) | AC-INT-015, 018, 021 | M13-C01, C04 | TC-INT-006–007, 009 |
| REQ-INT-009 | CAP-050 | Post-MVP (D104) | AC-INT-019 | M13-C04 | TC-INT-008 |
| REQ-INT-010 | CAP-050 | Post-MVP (D104) | AC-INT-022–024 | M19-C01 | TC-INT-010–011 |
| REQ-INT-011 | CAP-050 | Post-MVP (D104) | AC-INT-020 | M13-C04 | TC-INT-007 |

### Acquisition (post-MVP)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-ACQ-001 | CAP-061 | Post-MVP (D104) | AC-ACQ-001–002, 012, 015 | M13-C06, C07 | TC-ACQ-001, 004, 006 |
| REQ-ACQ-002 | CAP-061 | Post-MVP (D104) | AC-ACQ-003–004, 013 | M13-C06 | TC-ACQ-002–003 |
| REQ-ACQ-003 | CAP-061 | Post-MVP (D104) | AC-ACQ-005 | M13-C06 | TC-ACQ-003 |
| REQ-ACQ-004 | CAP-061 | Post-MVP (D104) | AC-ACQ-006, 008 | M13-C07 | TC-ACQ-004, 007 |
| REQ-ACQ-005 | CAP-061 | Post-MVP (D104) | AC-ACQ-007 | M13-C07 | TC-ACQ-004 |
| REQ-ACQ-006 | CAP-061 | Post-MVP (D104) | AC-ACQ-009 | M13-C07 | TC-ACQ-004 |
| REQ-ACQ-007 | CAP-061 | Post-MVP (D104) | AC-ACQ-010 | M13-C07 | TC-ACQ-005 |
| REQ-ACQ-008 | CAP-061 | Post-MVP (D104) | AC-ACQ-011 | M13-C07 | TC-ACQ-005–006 |
| REQ-ACQ-009 | CAP-061 | Post-MVP (D104) | AC-ACQ-014 | M13-C07 | TC-ACQ-004 |

Proposed rows (D128 to D137): every row below belongs to a specification that is not yet accepted.

### Customization (post-MVP, proposed D129)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-CFG-001 | CAP-040 | Post-MVP (D104) | AC-CFG-001–003 | M14-C01 | TC-CFG-001 |
| REQ-CFG-002 | CAP-040 | Post-MVP (D104) | AC-CFG-004–005 | M14-C02 | TC-CFG-002 |
| REQ-CFG-003 | CAP-040 | Post-MVP (D104) | AC-CFG-006–008 | M14-C03 | TC-CFG-003–004 |
| REQ-CFG-004 | CAP-040 | Post-MVP (D104) | AC-CFG-009, 020 | M14-C04 | TC-CFG-005, 008 |
| REQ-CFG-005 | CAP-033 | Post-MVP (D104) | AC-CFG-010 | M14-C05 | TC-CFG-004 |
| REQ-CFG-006 | CAP-041 | Post-MVP (D104) | AC-CFG-011–013, 015 | M14-C06 | TC-CFG-006 |
| REQ-CFG-007 | CAP-041 | Post-MVP (D104) | AC-CFG-014 | M14-C06 | TC-CFG-006 |
| REQ-CFG-008 | CAP-101 | Post-MVP (D104) | AC-CFG-016 | M14-C01 | TC-CFG-004 |
| REQ-CFG-009 | CAP-040 | Post-MVP (D104) | AC-CFG-017 | M14-C01 | TC-CFG-004 |
| REQ-CFG-010 | CAP-040 | Post-MVP (D104) | AC-CFG-018–019 | M14-C02, C06 | TC-CFG-007 |
| REQ-CFG-011 | CAP-040 | Post-MVP (D104) | AC-CFG-021 | M14-C06 | TC-CFG-002 |

### Data transfer (post-MVP, proposed D130)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-DAT-001 | CAP-030 | Post-MVP (D104) | AC-DAT-001–003 | M15-C01 | TC-DAT-001–002 |
| REQ-DAT-002 | CAP-030 | Post-MVP (D104) | AC-DAT-004, 017 | M15-C01 | TC-DAT-002, 006 |
| REQ-DAT-003 | CAP-030 | Post-MVP (D104) | AC-DAT-005–006 | M15-C02 | TC-DAT-003 |
| REQ-DAT-004 | CAP-030 | Post-MVP (D104) | AC-DAT-008–010 | M15-C02 | TC-DAT-003 |
| REQ-DAT-005 | CAP-030 | Post-MVP (D104) | AC-DAT-007 | M15-C02 | TC-DAT-003 |
| REQ-DAT-006 | CAP-030 | Post-MVP (D104) | AC-DAT-011, 018 | M15-C02 | TC-DAT-003, 005–006 |
| REQ-DAT-007 | CAP-030 | Post-MVP (D104) | AC-DAT-008 | M15-C02 | TC-DAT-003 |
| REQ-DAT-008 | CAP-031 | Post-MVP (D104) | AC-DAT-012, 019 | M15-C03 | TC-DAT-004, 006 |
| REQ-DAT-009 | CAP-031 | Post-MVP (D104) | AC-DAT-013, 015 | M15-C03 | TC-DAT-004 |
| REQ-DAT-010 | CAP-031 | Post-MVP (D104) | AC-DAT-014, 016 | M15-C03 | TC-DAT-001, 004 |
| REQ-DAT-011 | CAP-030 | Post-MVP (D104) | AC-DAT-020 | M15-C03 | TC-DAT-005 |

### Tenancy and Customers W1 extensions (post-MVP, proposed D131)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-TEN-016 | CAP-043 | Post-MVP (D104) | AC-TEN-058–060 | M16-C01 | TC-TEN-011 |
| REQ-TEN-017 | CAP-043 | Post-MVP (D104) | AC-TEN-061–062, 071 | M16-C01 | TC-TEN-011, 015 |
| REQ-TEN-018 | CAP-042 | Post-MVP (D104) | AC-TEN-063, 074 | M16-C03, M16-C04 | TC-TEN-012 |
| REQ-TEN-019 | CAP-042 | Post-MVP (D104) | AC-TEN-064–065, 069, 072 | M16-C04 | TC-TEN-013, 015 |
| REQ-TEN-020 | CAP-042 | Post-MVP (D104) | AC-TEN-066–067, 070 | M16-C05 | TC-TEN-014–015 |
| REQ-TEN-021 | CAP-042 | Post-MVP (D104) | AC-TEN-068, 073, 075 | M16-C03, M16-C04, M16-C05 | TC-TEN-012–014 |
| REQ-CUS-010 | CAP-034 | Post-MVP (D104) | AC-CUS-033–034, 039 | M16-C02 | TC-CUS-009–010 |
| REQ-CUS-011 | CAP-034 | Post-MVP (D104) | AC-CUS-035–036 | M16-C02 | TC-CUS-009 |
| REQ-CUS-012 | CAP-034 | Post-MVP (D104) | AC-CUS-037 | M16-C02 | TC-CUS-009 |
| REQ-CUS-013 | CAP-034 | Post-MVP (D104) | AC-CUS-038 | M16-C02 | TC-CUS-009 |

### Platform signal stream, Files and Notifications (post-MVP, proposed D132)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-PLT-028 | CAP-036 | Post-MVP (D104) | AC-PLT-052–054 | M17-C01 | TC-PLT-021 |
| REQ-FIL-001 | CAP-035 | Post-MVP (D104) | AC-FIL-001–003 | M17-C02 | TC-FIL-001–002 |
| REQ-FIL-002 | CAP-035 | Post-MVP (D104) | AC-FIL-004, 008 | M17-C02 | TC-FIL-002 |
| REQ-FIL-003 | CAP-035 | Post-MVP (D104) | AC-FIL-005–006 | M17-C02 | TC-FIL-003 |
| REQ-FIL-004 | CAP-035 | Post-MVP (D104) | AC-FIL-007, 010 | M17-C02 | TC-FIL-003–004 |
| REQ-FIL-005 | CAP-035 | Post-MVP (D104) | AC-FIL-009 | M17-C02 | TC-FIL-003 |
| REQ-FIL-006 | CAP-035 | Post-MVP (D104) | AC-FIL-009 | M17-C02 | TC-FIL-003 |
| REQ-NTF-001 | CAP-036 | Post-MVP (D104) | AC-NTF-001–002 | M17-C03 | TC-NTF-001 |
| REQ-NTF-002 | CAP-036 | Post-MVP (D104) | AC-NTF-003, 008 | M17-C03 | TC-NTF-002–003 |
| REQ-NTF-003 | CAP-036 | Post-MVP (D104) | AC-NTF-004 | M17-C03 | TC-NTF-002 |
| REQ-NTF-004 | CAP-036 | Post-MVP (D104) | AC-NTF-005 | M17-C03 | TC-NTF-003 |
| REQ-NTF-005 | CAP-036 | Post-MVP (D104) | AC-NTF-006 | M17-C03 | TC-NTF-001 |
| REQ-NTF-006 | CAP-036 | Post-MVP (D104) | AC-NTF-007 | M17-C03 | TC-NTF-002 |

### Conversations (post-MVP, proposed D133)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-COM-001 | CAP-051 | Post-MVP (D104) | AC-COM-001 | M18-C01 | TC-COM-001 |
| REQ-COM-002 | CAP-052 | Post-MVP (D104) | AC-COM-002, 020 | M18-C01 | TC-COM-001, 008 |
| REQ-COM-003 | CAP-051 | Post-MVP (D104) | AC-COM-003–005, 033 | M18-C02 | TC-COM-002, 005 |
| REQ-COM-004 | CAP-051 | Post-MVP (D104) | AC-COM-003, 006 | M18-C02 | TC-COM-002 |
| REQ-COM-005 | CAP-052 | Post-MVP (D104) | AC-COM-007, 034 | M18-C02 | TC-COM-002, 008 |
| REQ-COM-006 | CAP-052 | Post-MVP (D104) | AC-COM-008–009 | M18-C03 | TC-COM-003 |
| REQ-COM-007 | CAP-052 | Post-MVP (D104) | AC-COM-010, 021 | M18-C03 | TC-COM-004, 008 |
| REQ-COM-008 | CAP-053 | Post-MVP (D104) | AC-COM-011, 015 | M18-C04 | TC-COM-005 |
| REQ-COM-009 | CAP-052 | Post-MVP (D104) | AC-COM-013 | M18-C03 | TC-COM-005 |
| REQ-COM-010 | CAP-053 | Post-MVP (D104) | AC-COM-014 | M18-C04 | TC-COM-006 |
| REQ-COM-011 | CAP-052 | Post-MVP (D104) | AC-COM-012 | M18-C03 | TC-COM-009 |
| REQ-COM-012 | CAP-051 | Post-MVP (D104) | AC-COM-018 | M18-C07 | TC-COM-006 |
| REQ-COM-013 | CAP-051 | Post-MVP (D104) | AC-COM-022 | M18-C07 | TC-COM-009 |
| REQ-COM-014 | CAP-052 | Post-MVP (D104) | AC-COM-022 | M18-C07 | TC-COM-009 |
| REQ-COM-015 | CAP-051 | Post-MVP (D104) | AC-COM-016–017, 019 | M18-C02, C05, C06 | TC-COM-002, 007 |
| REQ-COM-016 | CAP-051 | Post-MVP (D104) | AC-COM-022 | M18-C07 | TC-COM-009 |
| REQ-INT-013 | CAP-051 | Post-MVP (D104) | AC-INT-027 | M18-C01 | TC-INT-012 |

### Forms, public API and scoring (post-MVP, proposed D134)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-INT-012 | CAP-062 | Post-MVP (D104) | AC-INT-025–026 | M19-C02 | TC-INT-011 |
| REQ-ACQ-010 | CAP-060 | Post-MVP (D104) | AC-ACQ-016–017 | M19-C03 | TC-ACQ-008 |
| REQ-ACQ-011 | CAP-060 | Post-MVP (D104) | AC-ACQ-019–020 | M19-C03 | TC-ACQ-009 |
| REQ-ACQ-012 | CAP-060 | Post-MVP (D104) | AC-ACQ-018 | M19-C03 | TC-ACQ-009 |
| REQ-ACQ-013 | CAP-060 | Post-MVP (D104) | AC-ACQ-021 | M19-C03 | TC-ACQ-009 |
| REQ-ACQ-014 | CAP-064 | Post-MVP (D104) | AC-ACQ-022 | M19-C04 | TC-ACQ-010–011 |
| REQ-LEA-012 | CAP-065 | Post-MVP (D104) | AC-LEA-036, 039 | M19-C05 | TC-LEA-021 |
| REQ-LEA-013 | CAP-065 | Post-MVP (D104) | AC-LEA-037–038 | M19-C05 | TC-LEA-021 |
| REQ-LEA-014 | CAP-065 | Post-MVP (D104) | AC-LEA-040 | M19-C05 | TC-LEA-022 |

### Automation and routing (post-MVP, proposed D135)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-AUT-001 | CAP-071 | Post-MVP (D104) | AC-AUT-001–003 | M20-C01 | TC-AUT-001–002 |
| REQ-AUT-002 | CAP-071 | Post-MVP (D104) | AC-AUT-004, 012 | M20-C01, C02 | TC-AUT-003, 005 |
| REQ-AUT-003 | CAP-071 | Post-MVP (D104) | AC-AUT-005 | M20-C01 | TC-AUT-003 |
| REQ-AUT-004 | CAP-071 | Post-MVP (D104) | AC-AUT-006–007 | M20-C01 | TC-AUT-003 |
| REQ-AUT-005 | CAP-071 | Post-MVP (D104) | AC-AUT-008 | M20-C01 | TC-AUT-003 |
| REQ-AUT-006 | CAP-071 | Post-MVP (D104) | AC-AUT-009 | M20-C01 | TC-AUT-004, 007 |
| REQ-AUT-007 | CAP-071 | Post-MVP (D104) | AC-AUT-010 | M20-C03 | TC-AUT-003, 008 |
| REQ-AUT-008 | CAP-071 | Post-MVP (D104) | AC-AUT-011, 016 | M20-C01, C03 | TC-AUT-003, 008 |
| REQ-AUT-009 | CAP-070 | Post-MVP (D104) | AC-AUT-013–015, 018 | M20-C04 | TC-AUT-006, 008 |
| REQ-AUT-010 | CAP-071 | Post-MVP (D104) | AC-AUT-017 | M20-C01 | TC-AUT-002 |

### Sales operations (post-MVP, proposed D136)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-SOP-001 | CAP-090 | Post-MVP (D104) | AC-SOP-001–002, 014 | M21-C01 | TC-SOP-002, 006 |
| REQ-SOP-002 | CAP-091 | Post-MVP (D104) | AC-SOP-003–004 | M21-C02 | TC-SOP-001, 003 |
| REQ-SOP-003 | CAP-091 | Post-MVP (D104) | AC-SOP-005, 015 | M21-C02 | TC-SOP-003, 006 |
| REQ-SOP-004 | CAP-091 | Post-MVP (D104) | AC-SOP-006, 008 | M21-C02, C03 | TC-SOP-003–004 |
| REQ-SOP-005 | CAP-091 | Post-MVP (D104) | AC-SOP-009–010 | M21-C03 | TC-SOP-004 |
| REQ-SOP-006 | CAP-091 | Post-MVP (D104) | AC-SOP-006–007 | M21-C02 | TC-SOP-003 |
| REQ-SOP-007 | CAP-094 | Post-MVP (D104) | AC-SOP-011–012, 016 | M21-C04 | TC-SOP-005–006 |
| REQ-SOP-008 | CAP-091 | Post-MVP (D104) | AC-SOP-011 | M21-C04 | TC-SOP-005 |
| REQ-SOP-009 | CAP-091 | Post-MVP (D104) | AC-SOP-013 | M21-C04 | TC-SOP-005 |

### Identity, MFA (expansion, proposed D139)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-IDN-014 | CAP-044 | Expansion (D138) | AC-IDN-011, 018 | M23-C01, M23-C02 | TC-IDN-011, 013 |
| REQ-IDN-015 | CAP-044 | Expansion (D138) | AC-IDN-012–015 | M23-C01 | TC-IDN-011–012 |
| REQ-IDN-016 | CAP-044 | Expansion (D138) | AC-IDN-016 | M23-C01 | TC-IDN-012 |
| REQ-IDN-017 | CAP-044 | Expansion (D138) | AC-IDN-017–018 | M23-C02 | TC-IDN-012–013 |
| REQ-IDN-018 | R15 | Demo (D238) | AC-IDN-019–026 | M10-C05 | TC-IDN-014–015 |

### Billing (expansion, proposed D140)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-BIL-001 | CAP-080 | Expansion (D138) | AC-BIL-001–002 | M24-C01 | TC-BIL-001 |
| REQ-BIL-002 | CAP-080 | Expansion (D138) | AC-BIL-001, 018 | M24-C01 | TC-BIL-001 |
| REQ-BIL-003 | CAP-080 | Expansion (D138) | AC-BIL-003 | M24-C02 | TC-BIL-004 |
| REQ-BIL-004 | CAP-080 | Expansion (D138) | AC-BIL-004–006 | M24-C02 | TC-BIL-002 |
| REQ-BIL-005 | CAP-080 | Expansion (D138) | AC-BIL-007–008, 015–016 | M24-C01 | TC-BIL-003 |
| REQ-BIL-006 | CAP-080 | Expansion (D138) | AC-BIL-009–010, 017 | M24-C01 | TC-BIL-001, 003 |
| REQ-BIL-007 | CAP-080 | Expansion (D138) | AC-BIL-012–014, 019–021 | M24-C03 | TC-BIL-004–006 |
| REQ-BIL-008 | CAP-080 | Expansion (D138) | AC-BIL-010–011 | M24-C01, M24-C02 | TC-BIL-002–003 |

### Conversations, WhatsApp (expansion, proposed D141)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-COM-017 | CAP-054 | Expansion (D138) | AC-COM-023 | M25-C02 | TC-COM-010 |
| REQ-COM-018 | CAP-054 | Expansion (D138) | AC-COM-024–026 | M25-C02 | TC-COM-010 |
| REQ-COM-019 | CAP-054 | Expansion (D138) | AC-COM-027, 032 | M25-C02, M25-C03 | TC-COM-011, 013 |
| REQ-COM-020 | CAP-054 | Expansion (D138) | AC-COM-031–032 | M25-C03 | TC-COM-012–013 |
| REQ-COM-021 | CAP-054 | Expansion (D138) | AC-COM-029–030 | M25-C01, M25-C03 | TC-COM-011 |
| REQ-COM-022 | CAP-054 | Expansion (D138) | AC-COM-028 | M25-C02 | TC-COM-010 |

### Calendar (expansion, proposed D142)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-CAL-001 | CAP-055 | Expansion (D138) | AC-CAL-001–003 | M26-C01 | TC-CAL-002 |
| REQ-CAL-002 | CAP-055 | Expansion (D138) | AC-CAL-002, 013 | M26-C01 | TC-CAL-002, 005 |
| REQ-CAL-003 | CAP-055 | Expansion (D138) | AC-CAL-005 | M26-C01 | TC-CAL-002 |
| REQ-CAL-004 | CAP-055 | Expansion (D138) | AC-CAL-004 | M26-C01 | TC-CAL-002 |
| REQ-CAL-005 | CAP-055 | Expansion (D138) | AC-CAL-006, 014 | M26-C02 | TC-CAL-003 |
| REQ-CAL-006 | CAP-055 | Expansion (D138) | AC-CAL-007 | M26-C03 | TC-CAL-001 |
| REQ-CAL-007 | CAP-055 | Expansion (D138) | AC-CAL-007–010, 012–013 | M26-C01, M26-C03 | TC-CAL-001, 004–005 |
| REQ-CAL-008 | CAP-055 | Expansion (D138) | AC-CAL-011 | M26-C03 | TC-CAL-004 |

### Marketing (expansion, proposed D143)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-MKT-001 | CAP-066 | Expansion (D138) | AC-MKT-001–002 | M27-C01 | TC-MKT-001–002 |
| REQ-MKT-002 | CAP-066 | Expansion (D138) | AC-MKT-005 | M27-C02 | TC-MKT-002 |
| REQ-MKT-003 | CAP-066 | Expansion (D138) | AC-MKT-003–004 | M27-C02 | TC-MKT-001, 003 |
| REQ-MKT-004 | CAP-066 | Expansion (D138) | AC-MKT-005–007, 013 | M27-C02, M27-C04 | TC-MKT-002–003 |
| REQ-MKT-005 | CAP-066 | Expansion (D138) | AC-MKT-008 | M27-C03 | TC-MKT-004 |
| REQ-MKT-006 | CAP-066 | Expansion (D138) | AC-MKT-009 | M27-C03 | TC-MKT-003 |
| REQ-MKT-007 | CAP-066 | Expansion (D138) | AC-MKT-012 | M27-C04 | TC-MKT-004 |
| REQ-MKT-008 | CAP-066 | Expansion (D138) | AC-MKT-010–011, 014 | M27-C03, M27-C04 | TC-MKT-003–005 |

### Support (expansion, proposed D144)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-SUP-001 | CAP-100 | Expansion (D138) | AC-SUP-001–002 | M28-C01 | TC-SUP-002 |
| REQ-SUP-002 | CAP-100 | Expansion (D138) | AC-SUP-001 | M28-C01 | TC-SUP-002 |
| REQ-SUP-003 | CAP-100 | Expansion (D138) | AC-SUP-003–004 | M28-C01 | TC-SUP-002 |
| REQ-SUP-004 | CAP-100 | Expansion (D138) | AC-SUP-005–006, 011 | M28-C02, M28-C03 | TC-SUP-001, 003 |
| REQ-SUP-005 | CAP-100 | Expansion (D138) | AC-SUP-007 | M28-C02 | TC-SUP-003 |
| REQ-SUP-006 | CAP-100 | Expansion (D138) | AC-SUP-008–009, 012 | M28-C01, M28-C03 | TC-SUP-002, 004 |
| REQ-SUP-007 | CAP-100 | Expansion (D138) | AC-SUP-010 | M28-C03 | TC-SUP-003 |

### Sales operations, invoices (expansion, proposed D145)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-SOP-010 | CAP-092 | Expansion (D138) | AC-SOP-017, 023 | M29-C01, M29-C02 | TC-SOP-008–009 |
| REQ-SOP-011 | CAP-092 | Expansion (D138) | AC-SOP-018–019, 024 | M29-C01 | TC-SOP-008, 010 |
| REQ-SOP-012 | CAP-092 | Expansion (D138) | AC-SOP-020, 023–024 | M29-C01, M29-C02 | TC-SOP-009–010 |
| REQ-SOP-013 | CAP-092 | Expansion (D138) | AC-SOP-021–023 | M29-C02 | TC-SOP-009 |

### Analytics, team report (expansion, proposed D146)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-ANL-008 | CAP-095 | Expansion (D138) | AC-ANL-036, 039 | M30-C01 | TC-ANL-009 |
| REQ-ANL-009 | CAP-095 | Expansion (D138) | AC-ANL-037–038 | M30-C01 | TC-ANL-009 |

### Integrations, outbound webhooks (expansion, proposed D146)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-INT-014 | CAP-056 | Expansion (D138) | AC-INT-028–029, 033 | M30-C02 | TC-INT-013–014 |
| REQ-INT-015 | CAP-056 | Expansion (D138) | AC-INT-029–031 | M30-C02 | TC-INT-013 |
| REQ-INT-016 | CAP-056 | Expansion (D138) | AC-INT-032 | M30-C02 | TC-INT-013 |

### Assistant (expansion, proposed D147)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-AIA-001 | CAP-120 | Expansion (D138) | AC-AIA-001 | M31-C01 | TC-AIA-002 |
| REQ-AIA-002 | CAP-120 | Expansion (D138) | AC-AIA-002–003, 008, 012 | M31-C01, M31-C02, M31-C03 | TC-AIA-001–002, 005 |
| REQ-AIA-003 | CAP-120 | Expansion (D138) | AC-AIA-004 | M31-C02 | TC-AIA-002 |
| REQ-AIA-004 | CAP-120 | Expansion (D138) | AC-AIA-005, 012 | M31-C03 | TC-AIA-003, 005 |
| REQ-AIA-005 | CAP-120 | Expansion (D138) | AC-AIA-005–007 | M31-C03 | TC-AIA-003–004 |
| REQ-AIA-006 | CAP-120 | Expansion (D138) | AC-AIA-009–010 | M31-C01 | TC-AIA-005 |
| REQ-AIA-007 | CAP-120 | Expansion (D138) | AC-AIA-002, 011 | M31-C01, M31-C02 | TC-AIA-002, 005 |

### Sites (expansion, proposed D148)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-SIT-001 | CAP-128 | Expansion (D138) | AC-SIT-001–002 | M32-C01 | TC-SIT-001 |
| REQ-SIT-002 | CAP-128 | Expansion (D138) | AC-SIT-004–006 | M32-C02 | TC-SIT-002 |
| REQ-SIT-003 | CAP-128 | Expansion (D138) | AC-SIT-007 | M32-C02 | TC-SIT-003 |
| REQ-SIT-004 | CAP-128 | Expansion (D138) | AC-SIT-008 | M32-C03 | TC-SIT-004 |
| REQ-SIT-005 | CAP-128 | Expansion (D138) | AC-SIT-009–010 | M32-C04 | TC-SIT-004 |
| REQ-SIT-006 | CAP-128 | Expansion (D138) | AC-SIT-003 | M32-C01 | TC-SIT-003 |
| REQ-SIT-007 | CAP-128 | Expansion (D138) | AC-SIT-011–012 | M32-C01, M32-C02 | TC-SIT-002, 005 |

### Operator console (D205)

| Requirement | Parent | Objective | Acceptance criteria | Chore | Tests |
|---|---|---|---|---|---|
| REQ-OPS-001 | CAP-037 | Expansion (D205) | AC-OPS-001–006 | M34-C01 | TC-OPS-001 |
| REQ-OPS-002 | CAP-037 | Expansion (D205) | AC-OPS-007 | M34-C01 | TC-OPS-002 |
| REQ-OPS-003 | CAP-037 | Expansion (D205) | AC-OPS-010–012, 024 | M34-C01, M34-C03 | TC-OPS-004 |
| REQ-OPS-004 | CAP-037 | Expansion (D205) | AC-OPS-008–009 | M34-C01 | TC-OPS-003 |
| REQ-OPS-005 | CAP-037 | Expansion (D205) | AC-OPS-013–017, 044 | M34-C02, M34-C07 | TC-OPS-004, 009, 019 |
| REQ-OPS-006 | CAP-037 | Expansion (D205) | AC-OPS-042–043 | M34-C07 | TC-OPS-009 |
| REQ-OPS-007 | CAP-037 | Expansion (D205) | AC-OPS-025–026 | M34-C04 | TC-OPS-006 |
| REQ-OPS-008 | CAP-037 | Expansion (D205) | AC-OPS-027–031 | M34-C04 | TC-OPS-006, 020 |
| REQ-OPS-009 | CAP-037 | Expansion (D205) | AC-OPS-032–035 | M34-C05 | TC-OPS-007 |
| REQ-OPS-010 | CAP-037 | Expansion (D205) | AC-OPS-045–051 | M34-C08 | TC-OPS-010, 019 |
| REQ-OPS-011 | CAP-037 | Expansion (D205) | AC-OPS-061–066 | M34-C11 | TC-OPS-013 |
| REQ-OPS-012 | CAP-037 | Expansion (D205) | AC-OPS-056–060 | M34-C10 | TC-OPS-012 |
| REQ-OPS-013 | CAP-037 | Expansion (D205) | AC-OPS-052–055 | M34-C09 | TC-OPS-011 |
| REQ-OPS-014 | CAP-037 | Expansion (D205) | AC-OPS-067–068 | M34-C12 | TC-OPS-014 |
| REQ-OPS-015 | CAP-037 | Expansion (D205) | AC-OPS-069–072 | M34-C12 | TC-OPS-014 |
| REQ-OPS-016 | CAP-037 | Expansion (D205) | AC-OPS-073–076 | M34-C13 | TC-OPS-015 |
| REQ-OPS-017 | CAP-037 | Expansion (D205) | AC-OPS-077–080 | M34-C14 | TC-OPS-016 |
| REQ-OPS-018 | CAP-037 | Expansion (D205) | AC-OPS-081–083 | M34-C15 | TC-OPS-016, 020 |
| REQ-OPS-019 | CAP-037 | Expansion (D205) | AC-OPS-036–037 | M34-C06 | TC-OPS-008 |
| REQ-OPS-020 | CAP-037 | Expansion (D205) | AC-OPS-038–040 | M34-C06 | TC-OPS-008 |
| REQ-OPS-021 | CAP-037 | Expansion (D205) | AC-OPS-040–041 | M34-C06 | TC-OPS-008 |
| REQ-OPS-022 | CAP-037 | Expansion (D205) | AC-OPS-084–088 | M34-C16 | TC-OPS-017, 020 |
| REQ-OPS-023 | CAP-037 | Expansion (D205) | AC-OPS-089–095 | M34-C17 | TC-OPS-003, 017, 020 |
| REQ-OPS-024 | CAP-037 | Expansion (D205) | AC-OPS-019–023 | M34-C03 | TC-OPS-005 |
| REQ-OPS-025 | CAP-037 | Expansion (D205) | AC-OPS-096–110 | M34-C18, M34-C19 | TC-OPS-018, 020 |
| REQ-OPS-026 | CAP-037 | Expansion (D205) | AC-OPS-018 | M34-C02 | TC-OPS-005 |

## 3. Chores to requirements, criteria and tests

The reverse view, one row per chore that owns criteria. Identity criteria (AC-IDN-001–010) belong to M02, already built. Criteria in parentheses after "also" in the implementation plan are not counted here.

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
| M12-C01 | REQ-PLT-020 | AC-PLT-035–037 (3) | TC-PLT-013 |
| M12-C02 | REQ-PLT-021 | AC-PLT-038 (1) | TC-PLT-014 |
| M12-C03 | REQ-PLT-025–026 | AC-PLT-046–050 (5) | TC-PLT-018–019 |
| M12-C04 | REQ-PLT-024 | AC-PLT-044–045 (2) | TC-PLT-017 |
| M12-C05 | REQ-PLT-023 | AC-PLT-041–043 (3) | TC-PLT-016 |
| M12-C06 | REQ-PLT-022 | AC-PLT-039–040 (2) | TC-PLT-015 |
| M12-C07 | REQ-PLT-027 | AC-PLT-051 (1) | TC-PLT-020 |
| M13-C01 | REQ-INT-001–002, 008 | AC-INT-001, 003, 021 (3) | TC-INT-001–002, 009 |
| M13-C02 | REQ-INT-002, 004, 006–007 | AC-INT-002, 007, 009–010, 017 (5) | TC-INT-001, 003, 006 |
| M13-C03 | REQ-INT-002–003, 005–007 | AC-INT-004–006, 008, 011–014, 016 (9) | TC-INT-002, 004–007 |
| M13-C04 | REQ-INT-008–009, 011 | AC-INT-015, 018–020 (4) | TC-INT-006–009 |
| M13-C06 | REQ-ACQ-001–003 | AC-ACQ-001–005, 013, 015 (7) | TC-ACQ-001–003, 006 |
| M13-C07 | REQ-ACQ-001, 004–009; REQ-LEA-011 | AC-ACQ-006–012, 014 (8) | TC-ACQ-004–007 |
| M14-C01 | REQ-CFG-001, 008–009 | AC-CFG-001–003, 016–017 (5) | TC-CFG-001, 004 |
| M14-C02 | REQ-CFG-002, 010 | AC-CFG-004–005, 018 (3) | TC-CFG-002, 007 |
| M14-C03 | REQ-CFG-003 | AC-CFG-006–008 (3) | TC-CFG-003–004 |
| M14-C04 | REQ-CFG-004 | AC-CFG-009, 020 (2) | TC-CFG-005, 008 |
| M14-C05 | REQ-CFG-005 | AC-CFG-010 (1) | TC-CFG-004 |
| M14-C06 | REQ-CFG-006–007, 010–011 | AC-CFG-011–015, 019, 021 (7) | TC-CFG-002, 006–007 |
| M15-C01 | REQ-DAT-001–002 | AC-DAT-001–004, 017 (5) | TC-DAT-001–002, 006 |
| M15-C02 | REQ-DAT-003–007 | AC-DAT-005–011, 018 (8) | TC-DAT-003, 005–006 |
| M15-C03 | REQ-DAT-008–011 | AC-DAT-012–016, 019–020 (7) | TC-DAT-001, 004–006 |
| M16-C01 | REQ-TEN-016–017 | AC-TEN-058–062, 071 (6) | TC-TEN-011, 015 |
| M16-C02 | REQ-CUS-010–013 | AC-CUS-033–039 (7) | TC-CUS-009–010 |
| M16-C03 | REQ-TEN-018, 021 | AC-TEN-074, 075 (2) | TC-TEN-012 |
| M16-C04 | REQ-TEN-018, 019, 021 | AC-TEN-063–065, 069, 072, 073 (6) | TC-TEN-012, 013, 015 |
| M16-C05 | REQ-TEN-020, 021 | AC-TEN-066–068, 070 (4) | TC-TEN-014–015 |
| M17-C01 | REQ-PLT-028 | AC-PLT-052–054 (3) | TC-PLT-021 |
| M17-C02 | REQ-FIL-001–006 | AC-FIL-001–010 (10) | TC-FIL-001–004 |
| M17-C03 | REQ-NTF-001–006 | AC-NTF-001–008 (8) | TC-NTF-001–003 |
| M18-C01 | REQ-COM-001–002; REQ-INT-013 | AC-COM-001–002, 020; AC-INT-027 (4) | TC-COM-001, 008; TC-INT-012 |
| M18-C02 | REQ-COM-003–005, 015 | AC-COM-003–007, 019, 033, 034 (8) | TC-COM-002, 005, 008 |
| M18-C03 | REQ-COM-006–007, 009, 011 | AC-COM-008–010, 012–013, 021 (6) | TC-COM-003–005, 008–009 |
| M18-C04 | REQ-COM-008, 010 | AC-COM-011, 014–015 (3) | TC-COM-005–006 |
| M18-C05 | REQ-COM-015 | AC-COM-016 (1) | TC-COM-007 |
| M18-C06 | REQ-COM-015 | AC-COM-017 (1) | TC-COM-007 |
| M18-C07 | REQ-COM-012–014, 016 | AC-COM-018, 022 (2) | TC-COM-006, 009 |
| M19-C01 | REQ-INT-010 | AC-INT-022–024 (3) | TC-INT-010–011 |
| M19-C02 | REQ-INT-012 | AC-INT-025–026 (2) | TC-INT-011 |
| M19-C03 | REQ-ACQ-010–013 | AC-ACQ-016–021 (6) | TC-ACQ-008–009 |
| M19-C04 | REQ-ACQ-014 | AC-ACQ-022 (1) | TC-ACQ-010–011 |
| M19-C05 | REQ-LEA-012–014 | AC-LEA-036–040 (5) | TC-LEA-021–022 |
| M20-C01 | REQ-AUT-001–006, 008, 010 | AC-AUT-001–009, 011, 017 (11) | TC-AUT-001–004, 007 |
| M20-C02 | REQ-AUT-002 | AC-AUT-012 (1) | TC-AUT-005 |
| M20-C03 | REQ-AUT-007–008 | AC-AUT-010, 016 (2) | TC-AUT-003, 008 |
| M20-C04 | REQ-AUT-009 | AC-AUT-013–015, 018 (4) | TC-AUT-006, 008 |
| M21-C01 | REQ-SOP-001 | AC-SOP-001–002, 014 (3) | TC-SOP-002, 006 |
| M21-C02 | REQ-SOP-002–004, 006 | AC-SOP-003–007, 015 (6) | TC-SOP-001, 003, 006 |
| M21-C03 | REQ-SOP-004–005 | AC-SOP-008–010 (3) | TC-SOP-004 |
| M21-C04 | REQ-SOP-007–009 | AC-SOP-011–013, 016 (4) | TC-SOP-005–006 |
| M10-C05 | REQ-IDN-018 | AC-IDN-019–026 (8) | TC-IDN-014–015 |
| M23-C01 | REQ-IDN-014–016 | AC-IDN-011–016 (6) | TC-IDN-011–012 |
| M23-C02 | REQ-IDN-014, 017 | AC-IDN-017–018 (2) | TC-IDN-012–013 |
| M24-C01 | REQ-BIL-001–002, 005–006, 008 | AC-BIL-001–002, 007–010, 015–018 (10) | TC-BIL-001, 003 |
| M24-C02 | REQ-BIL-003–004, 008 | AC-BIL-003–006, 011 (5) | TC-BIL-002, 004 |
| M24-C03 | REQ-BIL-007 | AC-BIL-012–014, 019–021 (6) | TC-BIL-004–006 |
| M25-C01 | REQ-COM-021 | AC-COM-029 (1) | TC-COM-011 |
| M25-C02 | REQ-COM-017–019, 022 | AC-COM-023–028 (6) | TC-COM-010–011 |
| M25-C03 | REQ-COM-019–021 | AC-COM-030–032 (3) | TC-COM-011–013 |
| M26-C01 | REQ-CAL-001–004, 007 | AC-CAL-001–005, 013 (6) | TC-CAL-002, 005 |
| M26-C02 | REQ-CAL-005 | AC-CAL-006, 014 (2) | TC-CAL-003 |
| M26-C03 | REQ-CAL-006–008 | AC-CAL-007–012 (6) | TC-CAL-001, 004 |
| M27-C01 | REQ-MKT-001 | AC-MKT-001–002 (2) | TC-MKT-001–002 |
| M27-C02 | REQ-MKT-002–004 | AC-MKT-003–007 (5) | TC-MKT-001–003 |
| M27-C03 | REQ-MKT-005–006, 008 | AC-MKT-008–011 (4) | TC-MKT-003–004 |
| M27-C04 | REQ-MKT-004, 007–008 | AC-MKT-012–014 (3) | TC-MKT-002, 004–005 |
| M28-C01 | REQ-SUP-001–003, 006 | AC-SUP-001–004, 008 (5) | TC-SUP-002 |
| M28-C02 | REQ-SUP-004–005 | AC-SUP-005–007 (3) | TC-SUP-001, 003 |
| M28-C03 | REQ-SUP-004, 006–007 | AC-SUP-009–012 (4) | TC-SUP-003–004 |
| M29-C01 | REQ-SOP-010–012 | AC-SOP-017–020, 024 (5) | TC-SOP-008–010 |
| M29-C02 | REQ-SOP-010, 012–013 | AC-SOP-021–023 (3) | TC-SOP-009 |
| M30-C01 | REQ-ANL-008–009 | AC-ANL-036–039 (4) | TC-ANL-009 |
| M30-C02 | REQ-INT-014–016 | AC-INT-028–033 (6) | TC-INT-013–014 |
| M31-C01 | REQ-AIA-001–002, 006–007 | AC-AIA-001, 008–011 (5) | TC-AIA-001–002, 005 |
| M31-C02 | REQ-AIA-002–003, 007 | AC-AIA-002–004 (3) | TC-AIA-002 |
| M31-C03 | REQ-AIA-002, 004–005 | AC-AIA-005–007, 012 (4) | TC-AIA-003–005 |
| M32-C01 | REQ-SIT-001, 006–007 | AC-SIT-001–003, 011 (4) | TC-SIT-001–003 |
| M32-C02 | REQ-SIT-002–003, 007 | AC-SIT-004–007, 012 (5) | TC-SIT-002–003, 005 |
| M32-C03 | REQ-SIT-004 | AC-SIT-008 (1) | TC-SIT-004 |
| M32-C04 | REQ-SIT-005 | AC-SIT-009–010 (2) | TC-SIT-004 |
| M34-C01 | REQ-OPS-001–004 | AC-OPS-001–012 (12) | TC-OPS-001–004 |
| M34-C02 | REQ-OPS-005, 026 | AC-OPS-013–018 (6) | TC-OPS-004–005, 019 |
| M34-C03 | REQ-OPS-003, 024 | AC-OPS-019–024 (6) | TC-OPS-004–005 |
| M34-C04 | REQ-OPS-007–008 | AC-OPS-025–031 (7) | TC-OPS-006, 020 |
| M34-C05 | REQ-OPS-009 | AC-OPS-032–035 (4) | TC-OPS-007 |
| M34-C06 | REQ-OPS-019–021 | AC-OPS-036–041 (6) | TC-OPS-008 |
| M34-C07 | REQ-OPS-005–006 | AC-OPS-042–044 (3) | TC-OPS-009 |
| M34-C08 | REQ-OPS-010 | AC-OPS-045–051 (7) | TC-OPS-010, 019 |
| M34-C09 | REQ-OPS-013 | AC-OPS-052–055 (4) | TC-OPS-011 |
| M34-C10 | REQ-OPS-012 | AC-OPS-056–060 (5) | TC-OPS-012 |
| M34-C11 | REQ-OPS-011 | AC-OPS-061–066 (6) | TC-OPS-013 |
| M34-C12 | REQ-OPS-014–015 | AC-OPS-067–072 (6) | TC-OPS-014 |
| M34-C13 | REQ-OPS-016 | AC-OPS-073–076 (4) | TC-OPS-015 |
| M34-C14 | REQ-OPS-017 | AC-OPS-077–080 (4) | TC-OPS-016 |
| M34-C15 | REQ-OPS-018 | AC-OPS-081–083 (3) | TC-OPS-016, 020 |
| M34-C16 | REQ-OPS-022 | AC-OPS-084–088 (5) | TC-OPS-017, 020 |
| M34-C17 | REQ-OPS-023 | AC-OPS-089–095 (7) | TC-OPS-003, 017, 020 |
| M34-C18 | REQ-OPS-025 | AC-OPS-096–102, 107–110 (11) | TC-OPS-018 |
| M34-C19 | REQ-OPS-025 | AC-OPS-103–106 (4) | TC-OPS-018, 020 |

Two test cases are cited by no criterion and are assigned directly: TC-PLT-011 (query compiler and injection fixtures, REQ-PLT-014) to M08-C01, and TC-ANL-006 (EXPLAIN plans on seeded data) to M08-C04 with a re-run in M09-C04. Three proposed performance tests are also assigned directly: TC-DAT-007 (10,000-row import and 5,000-row stream) to M15-C02, TC-FIL-005 (spike S-E, scanner sizing) to M17-C02, and TC-SOP-007 (spike S-B, PDF engine) to M21-C03.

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
| M22-C01 to C03, M33-C01 to C03 | Post-MVP and expansion release readiness (D137, D138) |
| M34-C20 | Operator console security review and release (D205) |

## 5. Checks

| Check | Result |
|---|---|
| Every module requirement has a chore | Yes (93 of 93 MVP requirements). Post-MVP proposed sessions (D129 to D136): 91 requirements and 157 criteria added, each criterion owned by one M14 to M21 chore; checked by `scripts/check-docs.mjs`. Expansion batch (D138): 64 requirements and 114 criteria added, owned by M23 to M32 chores |
| Every module requirement has criteria | Yes, except three verified by another module's criteria (REQ-CUS-009, REQ-LEA-010, REQ-PLT-014, cited in their criteria files) and Identity's planned requirements, whose criteria are written in their chores |
| Every acceptance criterion names a test case | Yes (293 of 293) |
| Every acceptance criterion is owned by exactly one chore | Yes, after Phase 7 corrections (283 non-Identity criteria, including the five CSRF criteria added by D42; Identity's 10 belong to M02). Before: AC-PLT-006 had no chore, AC-LEA-004 had two, and eleven criteria were assigned to a chore before the behaviour they test existed (AC-CUS-013, 014, 016, 018–020, 024, 025, 027, 030 to company chore M04-C01; AC-SAL-035, AC-LEA-015, AC-ENG-036, AC-ANL-029, 030 to chores that precede part of what they check) |
| Every test case is cited by a criterion or assigned to a chore | Yes. TC-PLT-011 and TC-ANL-006 have no criterion and are assigned directly (§3) |
| Roadmap test rows match owned criteria | Yes, after adding TC-LEA-004 and 007 to M05, TC-ENG-005 to M06 and TC-ENG-008 to M07 |
| Milestone labels agree between specifications and roadmap | Yes. TC-ANL-006 was labelled M09 in the Analytics specification; it now runs in M08-C04 and again in M09-C04 (D41) |
| Every product requirement maps to an objective | Yes. R01 had none; it now maps to OBJ-05, since secure accounts are the first condition of private data (D41) |
| Every MVP capability maps to a product requirement | Yes (CAP-021–CAP-023 to R01, R02, R11 and R15) |
| Built Identity behaviour with no written criterion | REQ-IDN-005 (sign-out) and REQ-IDN-006 (current identity) are exercised by the M02 session suite but have no `AC-*`. Accepted as retrospective (D41); criteria are added only if the behaviour changes |
