# Home Studio product roadmap

Build a measured house, revise it with a person or agent, and use that same model as a live Home Assistant dashboard. The house remains useful offline. The editable project, an unsaved draft, a published build and transient device state have different lifetimes.

The [project plan](plan.md) defines ownership. The [editor plan](editor-plan.md) covers editing invariants. The task files below hold scope, acceptance examples and current status. Proposal codes remain stable across discussions.

## Standalone Home Assistant and knowledge graph

**First priority.** Dispatch K1 (#278) and K2 (#279) in parallel before taking new work from the general queue. Run `bun run task next --by <name> --label ha-first` once per worker. The default queue is oldest-first. Keep `ha-first` on ready work only. K1 owns the HA adapter and fake server. K2 owns the pure graph and synthetic fixtures. Agree on a small versioned snapshot with instance, revision, capabilities, stable registry IDs, associations and timestamps before connecting the modules.

**First end-to-end milestone.** Open a public house in standalone Studio against fake HA with no companion installed. Select a room, follow a lamp to its entity and device, show the live state, and ask which windows lack contacts. Distinguish an unknown mapping from a confirmed absence. Rename an entity, disconnect and reconnect. Verify the graph converges, stale data is marked and no YAML, service call or deployed model changes. Check the same answers in the inspector and compact agent output.

| Order | Work | Exit condition |
| --- | --- | --- |
| P0 | K1 direct connection and K2 graph | Both run independently on fixtures and exchange a validated snapshot. |
| P1 | K3 synchronization, K5 queries, K12 drift and K7 history | Complete the standalone milestone. Use K4 only for measured API gaps. |
| P2 | K8 derived entities, K9 automation drafting, K10 solar estimates | Demonstrate reviewed outputs with provenance and explicit activation. |
| P3 | K6 optional App and K11 shared projects | Demonstrate the same editor and runtime across installations with recoverable drafts. |

Promote dependent tasks as their prerequisites pass. Use the existing E-series for the live workspace, commissioning, device actions, layers, playback, automation exploration and publishing. K tasks supply shared data and relationships. K9 owns automation authoring after E6 exploration. K7 supplies historical evidence for E5. K12 supplies findings for D6 and E7.

- K1 · [#278 Full Home Assistant access in standalone Studio](../tasks/0278-k1-full-home-assistant-access-in-standal.md)
- K2 · [#279 Home Knowledge Graph for model and HA relationships](../tasks/0279-k2-home-knowledge-graph-for-model-and-ha.md)
- K3 · [#280 Synchronize HA registries and live state into the graph](../tasks/0280-k3-synchronize-ha-registries-and-live-st.md)
- K4 · [#281 Versioned bridge for extended HA integration data](../tasks/0281-k4-versioned-bridge-for-extended-ha-inte.md)
- K5 · [#282 Give agents bounded access to house knowledge](../tasks/0282-k5-give-agents-bounded-access-to-house-k.md)
- K6 · [#283 Package Home Studio as an optional Home Assistant App](../tasks/0283-k6-package-home-studio-as-an-optional-ho.md)
- K7 · [#284 Investigate historical states and automation activity](../tasks/0284-k7-investigate-historical-states-and-aut.md)
- K8 · [#285 Expose selected model-derived HA entities](../tasks/0285-k8-expose-selected-model-derived-ha-enti.md)
- K9 · [#286 Design automations spatially in Studio](../tasks/0286-k9-design-automations-spatially-in-studi.md)
- K10 · [#287 Publish sunlight and shadow estimates to HA](../tasks/0287-k10-publish-sunlight-and-shadow-estimate.md)
- K11 · [#288 Share projects across desktop and HA installations](../tasks/0288-k11-share-projects-across-desktop-and-ha.md)
- K12 · [#289 Detect drift between model, deployment and Home Assistant](../tasks/0289-k12-detect-drift-between-model-deploymen.md)

## Round two · projects and agent efficiency

Dispatch P0 K1 and K2 first. For the new work, use `bun run task next --by <name> --label np-first` with available workers. The dashboard-first queue remains dedicated to L1, L3 and L9. The general queue dispatches oldest first.

- **Projects.** N1 owns archive reading and writing. N4 owns dependency discovery and asset diagnostics. Agree on a manifest and relative path rules first. Open a portable house with custom models in Safari, relink a missing asset, save and reopen the same geometry offline. Follow with N3 recovery, N2 home, N5 templates and N6 performance budgets.
- **Agents.** P6 owns repeatable public benchmarks. Capture a baseline while P1 builds revision deltas. Compare full and incremental inspection of the same kitchen change, including undo and stale revisions. Require equal results and report bytes saved. Follow with P2 recipes, P4 visual references, P5 annotations and P3 sandbox trials.
- **Follow-on work.** Promote O tasks as K foundations land, then Q experiments when their inputs exist. Fold S tasks into related editor work. The quick improvements section uses S1–S20 to preserve the existing R1 and R2 migration codes.
- **Shared round two checks.** Keep folder projects and legacy IDs usable. Check failed imports and edits leave the current draft intact. Exercise UI changes with keyboard and touch, and compare agent results against the same operations. Use synthetic HA data and keep private attachments, credentials and transient state out of shared fixtures. Check provenance and unavailable inputs for derived values.

## Supporting workstreams

These streams can continue alongside the standalone priority where ownership permits. Their numbering describes the editor sequence.

1. **Precision and everyday editing.** Start D5, C5, A6, A4, A10, D2, D6 and the R1 inventory in parallel where files permit. Then A1, A3, A5, A2, B4, C1–C4, C6 and B10. Exit when a person can trace, resize, furnish and reopen a measured home without losing a binding, and an agent can check the same result.
2. **Architecture and site.** Start with A8 sections and elevations, B1–B3 references and dimensions, A7 components and F2 profiles. Follow with A9, B5–B9 and the remaining F tools. On Hillside House, adjust an entrance, verify the terrain and foundation in section, then issue a scaled sheet.
3. **Agent collaboration.** Ship the command and query for each manual operation alongside it. Build D1 on A2 and D2, D3 on the existing fast previews and A8, D4 on D5 and D6, then D7. Compare a proposed renovation, interrupt it, resume with another agent and undo the accepted change in one step.
4. **Dashboard and Live experience.** The [3D-Hem dashboard plan](dashboard-plan.md) prioritizes L1 live floor plan, L3 departure checklists and L9 view designer in the P1 dashboard-first queue after K1 and K2. E1–E4 build on the shared viewer and fake HA harness. R2 and E7 prove a packaged release, failed upload recovery and rollback before retiring legacy paths. Add E5 and E6 once state provenance is visible. Verify a dashboard continues working when Studio is closed.
5. **Presentation and advanced tools.** Establish G0 budgets before G1–G4. Start H1 after D4, H3 after A10 and H10 after D3 and D6. Treat each remaining H feature as an independent experiment with a measured example before expanding it.

Only open tasks labelled `agent-ready` enter unattended dispatch. Promote planned work after its dependencies and acceptance scope are clear. Split large tasks into independently verifiable slices and link follow-ups in the parent log. Keep the parent open until every promised capability has coverage. The chat track awaits an owner decision.

## Acceptance checks shared across tracks

- **Modelling, drawings and site (A, B, F).** Use shared operations, metres and stable references. Preview, cancel, commit, undo, redo and reopen. Preserve comments, custom fields and HA references. Test a flat example and Hillside where grade matters. Compare plan, 3D and agent results.
- **Interaction (C).** Keep the canvas central. Use the existing warm neutrals, green active tools and orange selection with text or shape cues. Keep view controls stable, tools grouped by purpose, options beside the active tool and details in a collapsible inspector. Check keyboard, pointer, touch, focus restoration, 375 px phone, tablet and desktop. No model write from navigation.
- **Agents (D, I).** Exercise the same commands as the editor. Measure returned bytes and tool calls for a room edit. Return a revision, affected references and actionable errors. Test stale drafts, invalid operations, cancellations and an interrupted handover without partial writes.
- **Twin and packaging (E, R).** Compare identical builds and recorded fake states on Studio and the installed card. Include unavailable, stale, reconnect and mismatched builds. Verify observation, playback and edits make zero service calls. Keep device actions session-scoped and publishing explicit.
- **Rendering (G).** Compare fixed cameras and lighting across both hosts. Record build time, frame time and memory on a named device. Preserve the fast offline preview path and avoid persistent changes from styling a view.
- **Advanced (H).** Separate measured facts, derived estimates and guesses. Show source, assumptions and unresolved uncertainty. Test a known answer and an incomplete input. Keep personal records out of public fixtures and exports by default.

## Optional agent chat

A person selects a kitchen wall and asks “Can I fit three 60 cm cabinets here without moving the switch?” The agent receives the selection and available spans, checks geometry and returns a highlighted suggestion. The person moves the switch manually. Studio marks the proposal stale, recomputes affected checks and shows a revised comparison before applying anything.

1. **Ask.** A dock beside the canvas or a phone sheet shows removable context chips for selection, floor, view and draft revision. Send a compact summary first. Fetch bounded geometry on demand and show a thumbnail only when useful. Give the user a preview of outgoing context, destination, history and cost or usage when available.
2. **Propose.** The provider requests typed project tools. Studio stages operations on a draft copy and computes the change list, previews, lost references and validation findings locally. The model supplies intent. Studio resolves exact geometry.
3. **Apply.** The user can inspect, reject or accept compatible groups. Check the unsaved draft revision again, handle conflicts and record one undo step. Saving, publishing and operating devices are separate actions.
4. **Resume.** Store an optional local handoff with the goal, base revision, relevant IDs, pending proposal, completed checks and next action. Offer a compact summary when changing agents. Keep private transcripts, credentials and live history outside house YAML.

Start with a fake provider. Evaluate a local agent bridge and a configurable hosted API separately. A desktop app subscription, API access and an agent session are distinct capabilities. Require an explicit connection and document authentication and billing for each supported adapter. Use project-scoped tools with no arbitrary shell, filesystem, HA service or publish capability. Keep editing and CLI workflows available during an outage.

## Task index

### Precision modelling

- A1 · [#208 Edit dimensions directly on the drawing](../tasks/0208-edit-dimensions-directly-on-the-drawing.md)
- A2 · [#213 Keep relationships when geometry moves](../tasks/0213-keep-relationships-when-geometry-moves.md)
- A3 · [#210 Align, distribute and mirror selections](../tasks/0210-align-distribute-and-mirror-selections.md)
- A4 · [#211 Construction guides and snap tracking](../tasks/0211-construction-guides-and-snap-tracking.md)
- A5 · [#212 Offset, extend, trim and split geometry](../tasks/0212-offset-extend-trim-and-split-geometry.md)
- A6 · [#209 Selection sets, groups and isolation](../tasks/0209-selection-sets-groups-and-isolation.md)
- A7 · [#222 Reusable parametric building components](../tasks/0222-reusable-parametric-building-components.md)
- A8 · [#221 Measured sections and editable wall elevations](../tasks/0221-measured-sections-and-editable-wall-elev.md)
- A9 · [#223 Push, pull and cut architectural solids](../tasks/0223-push-pull-and-cut-architectural-solids.md)
- A10 · [#224 Calibrate plan images and scanned drawings](../tasks/0224-calibrate-plan-images-and-scanned-drawin.md)

### Floor plans and drawings

- B1 · [#225 Trace calibrated references across floors](../tasks/0225-trace-calibrated-references-across-floor.md)
- B2 · [#226 Overlay adjacent floors](../tasks/0226-overlay-adjacent-floors.md)
- B3 · [#227 Associative dimension chains](../tasks/0227-associative-dimension-chains.md)
- B4 · [#214 Repair rooms after boundary changes](../tasks/0214-repair-rooms-after-boundary-changes.md)
- B5 · [#228 Architectural drawing presets](../tasks/0228-architectural-drawing-presets.md)
- B6 · [#229 Automatic plan dimensions](../tasks/0229-automatic-plan-dimensions.md)
- B7 · [#230 Scaled drawing sheets](../tasks/0230-scaled-drawing-sheets.md)
- B8 · [#231 Existing, demolition and proposed plans](../tasks/0231-existing-demolition-and-proposed-plans.md)
- B9 · [#232 Electrical and low-voltage layout](../tasks/0232-electrical-and-low-voltage-layout.md)
- B10 · [#220 Linked plan and 3D viewports](../tasks/0220-linked-plan-and-3d-viewports.md)

### Editor experience

- C1 · [#216 Consistent contextual property inspector](../tasks/0216-consistent-contextual-property-inspector.md)
- C2 · [#217 Search actions from the keyboard](../tasks/0217-search-actions-from-the-keyboard.md)
- C3 · [#215 Searchable project navigator](../tasks/0215-searchable-project-navigator.md)
- C4 · [#218 Direct on-canvas editing handles](../tasks/0218-direct-on-canvas-editing-handles.md)
- C5 · [#207 Shared property controls and themes](../tasks/0207-shared-property-controls-and-themes.md)
- C6 · [#219 Adapt workspaces to phone, tablet and desktop](../tasks/0219-adapt-workspaces-to-phone-tablet-and-des.md)

### Agent workflows

- D1 · [#233 Semantic architectural commands](../tasks/0233-semantic-architectural-commands.md)
- D2 · [#234 Compact spatial queries](../tasks/0234-compact-spatial-queries.md)
- D3 · [#235 Diagnostic views for agents](../tasks/0235-diagnostic-views-for-agents.md)
- D4 · [#236 Review agent proposals against the current draft](../tasks/0236-review-agent-proposals-against-the-curre.md)
- D5 · [#206 Stable references across structural edits](../tasks/0206-stable-references-across-structural-edit.md)
- D6 · [#237 Shared project health report](../tasks/0237-shared-project-health-report.md)
- D7 · [#238 Optional MCP tools for modelling](../tasks/0238-optional-mcp-tools-for-modelling.md)

### Live digital twin

- E1 · [#239 Dedicated Live workspace](../tasks/0239-dedicated-live-workspace.md)
- E2 · [#240 Commission a house from HA registries](../tasks/0240-commission-a-house-from-ha-registries.md)
- E3 · [#241 Shared device capability catalogue](../tasks/0241-shared-device-capability-catalogue.md)
- E4 · [#242 Switchable digital twin layers](../tasks/0242-switchable-digital-twin-layers.md)
- E5 · [#243 Read-only historical playback](../tasks/0243-read-only-historical-playback.md)
- E6 · [#244 Spatial automation explorer](../tasks/0244-spatial-automation-explorer.md)
- E7 · [#245 Publish a matched model with rollback](../tasks/0245-publish-a-matched-model-with-rollback.md)

### Terrain and site

- F1 · [#246 Terrain sculpting brushes](../tasks/0246-terrain-sculpting-brushes.md)
- F2 · [#247 Edit a vertical terrain profile](../tasks/0247-edit-a-vertical-terrain-profile.md)
- F3 · [#248 Foundation strategies on sloping plots](../tasks/0248-foundation-strategies-on-sloping-plots.md)
- F4 · [#249 Grade driveway and path profiles](../tasks/0249-grade-driveway-and-path-profiles.md)
- F5 · [#250 Cut and fill estimates](../tasks/0250-cut-and-fill-estimates.md)
- F6 · [#251 Slope and rain runoff study](../tasks/0251-slope-and-rain-runoff-study.md)
- F7 · [#252 Suggest retaining walls](../tasks/0252-suggest-retaining-walls.md)
- F8 · [#253 Parcel boundaries and setback guides](../tasks/0253-parcel-boundaries-and-setback-guides.md)
- F9 · [#254 Procedural planting brush](../tasks/0254-procedural-planting-brush.md)
- F10 · [#255 Register survey and parcel data](../tasks/0255-register-survey-and-parcel-data.md)

### Rendering

- G0 · [#272 Draft, Studio and Presentation rendering profiles](../tasks/0272-draft-studio-and-presentation-rendering.md)
- G1 · [#256 Architectural material browser](../tasks/0256-architectural-material-browser.md)
- G2 · [#257 Architectural lighting design](../tasks/0257-architectural-lighting-design.md)
- G3 · [#258 Saved views and camera paths](../tasks/0258-saved-views-and-camera-paths.md)
- G4 · [#259 Presentation and diagnostic styles](../tasks/0259-presentation-and-diagnostic-styles.md)

### Advanced capabilities

- H1 · [#260 Design alternatives and comparison](../tasks/0260-design-alternatives-and-comparison.md)
- H2 · [#261 Assisted reality capture](../tasks/0261-assisted-reality-capture.md)
- H3 · [#262 Guided measurement sessions](../tasks/0262-guided-measurement-sessions.md)
- H4 · [#263 Personal inventory and object records](../tasks/0263-personal-inventory-and-object-records.md)
- H5 · [#264 Smart home coverage planner](../tasks/0264-smart-home-coverage-planner.md)
- H6 · [#265 Sun and shadow study](../tasks/0265-sun-and-shadow-study.md)
- H7 · [#266 Renovation feasibility assistant](../tasks/0266-renovation-feasibility-assistant.md)
- H8 · [#267 Spatial HA troubleshooting](../tasks/0267-spatial-ha-troubleshooting.md)
- H9 · [#268 Hidden infrastructure and construction records](../tasks/0268-hidden-infrastructure-and-construction-r.md)
- H10 · [#269 Automated visual inspection tour](../tasks/0269-automated-visual-inspection-tour.md)

### Repository transition

- R1 · [#270 Move remaining authoring tools into Studio](../tasks/0270-move-remaining-authoring-tools-into-stud.md)
- R2 · [#271 Release one viewer for both hosts](../tasks/0271-release-one-viewer-for-both-hosts.md)

### Agent chat proposals

- I1 · [#273 Selection-aware agent chat prototype](../tasks/0273-selection-aware-agent-chat-prototype.md)
- I2 · [#274 Connect an optional agent provider](../tasks/0274-connect-an-optional-agent-provider.md)
- I3 · [#275 Review changes proposed in chat](../tasks/0275-review-changes-proposed-in-chat.md)

### N · Project management

- N1 · [#304 Portable .hstudio project archives](../tasks/0304-n1-portable-hstudio-project-archives.md)
- N2 · [#305 Project home and recovery screen](../tasks/0305-n2-project-home-and-recovery-screen.md)
- N3 · [#306 Recoverable project snapshots](../tasks/0306-n3-recoverable-project-snapshots.md)
- N4 · [#307 Asset inventory and bulk relinking](../tasks/0307-n4-asset-inventory-and-bulk-relinking.md)
- N5 · [#308 Configurable house templates](../tasks/0308-n5-configurable-house-templates.md)
- N6 · [#309 Measured dashboard performance budgets](../tasks/0309-n6-measured-dashboard-performance-budget.md)

### P · Agent efficiency

- P1 · [#310 Incremental agent context by revision](../tasks/0310-p1-incremental-agent-context-by-revision.md)
- P2 · [#311 Reusable modelling recipes](../tasks/0311-p2-reusable-modelling-recipes.md)
- P3 · [#312 Sandbox for agent design trials](../tasks/0312-p3-sandbox-for-agent-design-trials.md)
- P4 · [#313 Resolve numbered visual references](../tasks/0313-p4-resolve-numbered-visual-references.md)
- P5 · [#314 Spatial instructions for agents](../tasks/0314-p5-spatial-instructions-for-agents.md)
- P6 · [#315 Repeatable agent modelling benchmarks](../tasks/0315-p6-repeatable-agent-modelling-benchmarks.md)

### O · House knowledge

- O1 · [#316 Explore physical and logical house relationships](../tasks/0316-o1-explore-physical-and-logical-house-re.md)
- O2 · [#317 Measurement provenance and confidence](../tasks/0317-o2-measurement-provenance-and-confidence.md)
- O3 · [#318 Digital twin completeness report](../tasks/0318-o3-digital-twin-completeness-report.md)
- O4 · [#319 Persistent installation identity](../tasks/0319-o4-persistent-installation-identity.md)
- O5 · [#320 Spatially calculated sensors](../tasks/0320-o5-spatially-calculated-sensors.md)
- O6 · [#321 Translate spatial language into structured queries](../tasks/0321-o6-translate-spatial-language-into-struc.md)
- O7 · [#322 Saved dynamic collections](../tasks/0322-o7-saved-dynamic-collections.md)

### Q · Advanced features

- Q1 · [#323 Walk-through digital twin calibration](../tasks/0323-q1-walk-through-digital-twin-calibration.md)
- Q2 · [#324 Augmented reality inspection](../tasks/0324-q2-augmented-reality-inspection.md)
- Q3 · [#325 Spatial audio planning](../tasks/0325-q3-spatial-audio-planning.md)
- Q4 · [#326 Compare seasonal property simulations](../tasks/0326-q4-compare-seasonal-property-simulations.md)
- Q5 · [#327 Isolated smart home scenario simulator](../tasks/0327-q5-isolated-smart-home-scenario-simulato.md)
- Q6 · [#328 Physical renovation timeline](../tasks/0328-q6-physical-renovation-timeline.md)
- Q7 · [#329 Generate a digital house handbook](../tasks/0329-q7-generate-a-digital-house-handbook.md)

### R · Everyday improvements (S1–S20)

- S1 · [#330 Recent commands and favourite tools](../tasks/0330-s1-recent-commands-and-favourite-tools.md)
- S2 · [#331 Unified house search](../tasks/0331-s2-unified-house-search.md)
- S3 · [#332 Context menus on the canvas](../tasks/0332-s3-context-menus-on-the-canvas.md)
- S4 · [#333 Edit numeric labels in place](../tasks/0333-s4-edit-numeric-labels-in-place.md)
- S5 · [#334 Precision stepping in numeric fields](../tasks/0334-s5-precision-stepping-in-numeric-fields.md)
- S6 · [#335 Copy typed properties between fields](../tasks/0335-s6-copy-typed-properties-between-fields.md)
- S7 · [#336 Remember inspector layout](../tasks/0336-s7-remember-inspector-layout.md)
- S8 · [#337 Momentary X-ray view](../tasks/0337-s8-momentary-x-ray-view.md)
- S9 · [#338 Selection breadcrumbs](../tasks/0338-s9-selection-breadcrumbs.md)
- S10 · [#339 Highlight undo and redo changes](../tasks/0339-s10-highlight-undo-and-redo-changes.md)
- S11 · [#340 Preview menu commands on hover](../tasks/0340-s11-preview-menu-commands-on-hover.md)
- S12 · [#341 Recently placed furniture](../tasks/0341-s12-recently-placed-furniture.md)
- S13 · [#342 Pin materials and models](../tasks/0342-s13-pin-materials-and-models.md)
- S14 · [#343 Drop GLB files onto the canvas](../tasks/0343-s14-drop-glb-files-onto-the-canvas.md)
- S15 · [#344 Dimension labels on selection bounds](../tasks/0344-s15-dimension-labels-on-selection-bounds.md)
- S16 · [#345 Quick room isolation](../tasks/0345-s16-quick-room-isolation.md)
- S17 · [#346 Show inherited and overridden properties](../tasks/0346-s17-show-inherited-and-overridden-proper.md)
- S18 · [#347 Camera Back command](../tasks/0347-s18-camera-back-command.md)
- S19 · [#348 Resize the inspector](../tasks/0348-s19-resize-the-inspector.md)
- S20 · [#349 Customizable keyboard shortcuts](../tasks/0349-s20-customizable-keyboard-shortcuts.md)
