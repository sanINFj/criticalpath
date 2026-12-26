# ASAP: Verilog-A and reusable semiconductor device modelling

## Goal

Extend the existing ASAP application so users can define or import semiconductor
device models, compile Verilog-A, store reusable models in a managed library,
place custom devices in ordinary schematics, and simulate them through ngspice.

This is an extension of the existing Electron + React + React Flow application,
not a separate simulator or replacement for the current schematic editor.

## Correct development baseline

The feature branch is based on `ai-integration`, not `main`. The current
`ai-integration` snapshot contains:

- The Electron main process and its ngspice execution handler in
  `src/main/index.ts`.
- A preload bridge in `src/preload/index.ts` and its declarations in
  `src/preload/index.d.ts`.
- The React Flow schematic editor in `src/renderer/src/App.tsx`.
- Schematic symbols and pin handles in
  `src/renderer/src/components/schematic/SchematicNode.tsx`.
- SPICE netlist generation in `src/renderer/src/simulation/netlist.ts`.
- Shared circuit contracts in `src/shared/circuit.ts`.

The current netlist exporter supports a limited set of two-terminal passive
components and independent sources. The Electron runner validates a restricted
netlist and currently rejects model-loading directives and custom device lines.
Those are the integration points that must be extended deliberately. Do not
assume the older `EDAforModelling` branch architecture is present here.

## User-facing capabilities

1. **Model workspace**
   - Import a `.va` source file or create a Verilog-A model.
   - Inspect/edit source and view compiler diagnostics.
   - Import native SPICE `.model` and `.subckt` definitions as a later-compatible
     model format.

2. **Reusable device library**
   - Persist model source and metadata in an ASAP-managed application directory.
   - Record model identity, module/model name, ordered terminals, parameters,
     source format, compilation state and diagnostics.
   - Keep the reusable model definition separate from each schematic instance.

3. **Compiler integration**
   - Detect a supported OpenVAF executable and report availability/version.
   - Compile only after an explicit user action.
   - Run the compiler in Electron's main process using managed paths.
   - Capture stdout, stderr, exit status and the generated OSDI artifact.
   - Mark a model ready only after the expected output exists and validation
     succeeds.

4. **Schematic integration**
   - Show saved models in the component library.
   - Place custom multi-terminal devices and connect every model terminal.
   - Preserve the exact terminal order declared by the Verilog-A module.
   - Allow instance-level parameter overrides without modifying the library
     master model.

5. **Simulation integration**
   - Load compiled OSDI models before netlist parsing.
   - Emit the Verilog-A model card and an `N`-prefixed instance with the correct
     terminal order and parameter values.
   - Retain the existing supported passive/source component behaviour.
   - Report missing compiler, incompatible ngspice, model-load and simulation
     errors clearly.

6. **AI assistance**
   - Add AI-assisted model templates, code explanations and compiler-error
     interpretation after the deterministic model workflow works.
   - Keep generated code reviewable and require user confirmation before
     replacing a saved model.

## Technical execution path

OpenVAF is the first compiler target. Its documented basic invocation is
`openvaf model.va`, which produces an `.osdi` artifact. ngspice loads that
artifact with `pre_osdi path/to/model.osdi` in a `.control` block before
netlist resolution. Verilog-A devices use an `N`-prefixed instance designator,
and the model card identifies the Verilog-A module name.

Before enabling this path, ASAP must detect the installed ngspice version and
verify that the executable has OSDI support. ngspice 39 or later provides the
OSDI interface, but a version check alone is not a substitute for an actual
load-and-simulate smoke test.

References:
- OpenVAF usage: https://openvaf.github.io/docs/getting-started/usage/
- ngspice OSDI overview: https://ngspice.sourceforge.io/osdi.html
- OpenVAF installation and platform support:
  https://openvaf.github.io/docs/getting-started/installation/

## Implementation sequence

### Milestone 1 — model contracts and safe storage
- [x] Add shared model, terminal and parameter types.
- [x] Add metadata/path validation helpers.
- [ ] Add managed import, persistence, listing and deletion in the Electron main
      process.
- [ ] Add tests for validation, duplicate IDs and path traversal rejection.

### Milestone 2 — compiler and capability detection
- [ ] Detect OpenVAF and ngspice executables on supported platforms.
- [ ] Expose capability checks through a narrow preload API.
- [ ] Compile a managed `.va` source file to OSDI with bounded execution time
      and captured diagnostics.
- [ ] Verify a known-good example model compiles and loads.

### Milestone 3 — multi-terminal schematic and netlist support
- [ ] Extend schematic node data to reference a saved model ID and ordered
      terminal metadata.
- [ ] Render/connect variable-count pins rather than assuming two terminals.
- [ ] Extend netlist generation for Verilog-A model cards and `N` instances.
- [ ] Extend the main-process netlist policy to allow only generated,
      validated OSDI loading and supported custom-device syntax.
- [ ] Run a real DC operating-point and sweep smoke test with a custom device.

### Milestone 4 — model workspace and AI workflow
- [ ] Add model import/editor/library UI.
- [ ] Add compile status, diagnostics and parameter inspection.
- [ ] Add model selection and instance parameter editing to the schematic.
- [ ] Add AI assistance for templates and error explanations, with explicit
      user approval before source changes.

## Safety and compatibility constraints

- Never execute compiler commands or accept arbitrary filesystem paths from the
  renderer.
- Keep source and compiled files inside an application-managed model directory.
- Use argument arrays with `shell: false`; enforce file-size and execution-time
  limits.
- Treat imported Verilog-A as executable model source. Compilation/loading
  requires explicit user action.
- Do not mark a model ready merely because the compiler process returned zero;
  verify the expected OSDI file and run a simulator load test.
- Do not bundle OpenVAF until platform support, licensing and distribution have
  been checked. Initially support a detected user-installed compiler.
- Preserve existing schematic documents and existing simulation behaviour.
