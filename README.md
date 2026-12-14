# Person

[![CI](https://github.com/rugbedbugg/Person/actions/workflows/ci.yml/badge.svg)](https://github.com/rugbedbugg/Person/actions/workflows/ci.yml)

A persistent developmental agent architecture that constructs and revises beliefs through embodied experience. Minecraft Java Edition 1.16.1 is its first controlled environment.

One invariant governs the stack: Python proposes intentions (`SkillInvocation`) while Node decides what is physically permitted. Person makes no claim of consciousness, sentience or AGI. Every entry below uses strict validation status terms: **IMPLEMENTED**, **TESTED IN FIXTURE**, **CONFORMANCE-TESTED**, **LIVE-VALIDATED IN MINECRAFT** or **PLANNED**.

## Research Log

### 2026-09-15: Survival vertical slice (`v0.1.0-foundation`)

Built the two-process architecture (Node parent, Python cognition over stdio), canonical JSON Schema protocol, L0-L4 safety kernel, 21 survival skills, symbolic means-ends planner, Beta-posterior evidence policy, append-only journal with atomic snapshots and deterministic fixture world. **TESTED IN FIXTURE**.

### 2026-09-15: Reality hardening and first live contact

Audited the Mineflayer adapter against `mineflayer` 4.39.0 and 1.16.1 data tables. Built a 27-test conformance double and fixed 6 defects: sparse entity metadata crash, named-animal detection, hostile registry coverage, neutral-mob threat tracking, live container inspection and server-authoritative recipes. Connected `person observe` to a live 1.16.1 LAN world, which exposed 4 further defects (biome lookup, player identity, category-balanced resource perception and passive-entity region filtering). **CONFORMANCE-TESTED** and **LIVE-VALIDATED IN MINECRAFT** (observation only).

### 2026-09-16: First live skills

Verified all 4 observation fixes on a second live LAN contact. Built `person skill-test` on the shared safety-dispatch path. Validated `wait_safely` (1 run) and `return_home` (2 runs) on a disposable LAN world. **LIVE-VALIDATED IN MINECRAFT** (2 skills).

### 2026-09-22 to 2026-09-26: Bounded cognitive stack

Added the perception firewall (camera pose, FOV, occlusion, relative bearings), directed gaze with bounded information seeking, episodic memory with typed cued recall (capped at 3), drifting self-motion and cognitive places (exact `homeDistance` retired), persistent projects, decaying functional affect, learned effect reliability and falsifiable causal hypotheses tested by bounded experiments. **TESTED IN FIXTURE**.

### 2026-09-29: Dedicated server checkpoint and R1.5/R2 affect closure

Ran a 6-check live checkpoint on a local headless 1.16.1 dedicated server covering bounded perception, gaze rotation, visible vs occluded threats, safety-kernel independence and restart reconstruction across two 8-decision autonomous episodes. Validated `look_around` live. Built the seeded R1.5/R2 benchmark suite with frozen held-out splits (A2, B2, C2, D2). Closed R2: interoceptive affect holds as persistent state with no held-out behavioral divergence in the exercised channels. **LIVE-VALIDATED IN MINECRAFT** (3 of 24 skills) and **TESTED IN FIXTURE**.

### 2026-09-30 to 2026-10-01: Continuity, air safety and deliberation boundary

Added founding and root binding (`person-NNN`), world-availability reconnection, respawn and permadeath lifecycles and `restore_air` for L0 suffocation emergencies (checked live once). Built the provider-neutral System-2 deliberation boundary, metareasoning triggers, shadow and active habit formation and affective arbitration. **TESTED IN FIXTURE**.

### 2026-10-03 to 2026-10-06: Environment-neutral epistemic core (`person-000-pre-ada`)

Separated Person's core from Minecraft (`environments/minecraft/`). Added `packages/epistemics/` with explicit provenance classes and scoped fact beliefs. Separated canonical event history from admitted evidence and replaced the single world-model interface with plural predictive models. **TESTED IN FIXTURE**.

### 2026-12-13: Lightweight repository reset and headless control check

Untracked historical evidence dumps, superseded regression snapshots, duplicate benchmark scripts and legacy markdown bloat from git history. Verified unattended headless Minecraft 1.16.1 server startup and Mineflayer bot control on Nix.

### 2026-12-14: C7 deliberation evaluation suite (`8/8` C7B scenarios)

Completed and integrated the C7B cognitive-backend evaluation suite (`RF-1` to `RF-3`, `NVP-1` to `NVP-3`, `ER-1`, `ADV-1`) with hazard fleeing, sealed-shelter doorway recovery and single-table crafting fixes. All 8 scenarios pass solvability preflight (negative System-1 failure and grounded oracle resolution). **TESTED IN FIXTURE**.

### 2026-12-14: Full skill library live validation (`24/24` skills)

Validated all 24 skills in the Minecraft 1.16.1 skill library live through `person skill-test` on a local headless server. Exposed and fixed four live-only defects: hydrating owned storage and placed workstation provenance from `PlacementLedger` across restarts, skipping furnaces in `loot_permitted_container`, chasing fleeing passive animals between melee swings and stepping clear of a target block's hitbox before placing. **LIVE-VALIDATED IN MINECRAFT** (`24/24` skills).

## Open Frontiers

- Multi-day autonomous survival episodes and canonical founding of Ada (`person-000`) remain **PLANNED**.
- Semantic and autobiographical memory, consolidation and knowledge promotion remain **PLANNED**.
- Social perception, bounded communication, multi-Person simulation and civilization experiments remain **PLANNED**.

## Verification

```bash
mise run check
```
