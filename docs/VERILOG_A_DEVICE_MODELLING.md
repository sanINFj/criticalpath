# ASAP: Verilog-A and reusable device modelling

## Goal

Allow a user to define or import a semiconductor device model, validate it,
compile Verilog-A models, save the resulting model in a reusable library, and
place instances of that model into ordinary ASAP schematics.

The existing Electron + React + React Flow application and ngspice runner stay
the host application. This feature extends the existing workflow; it is not a
separate simulator or a replacement for the current component library.

## Current baseline inspected

- Electron main process owns ngspice execution in `src/main/spiceRunner.ts`.
- The renderer builds circuit netlists in
  `src/renderer/src/utils/spiceNetlist.ts`.
- Shared circuit/component contracts live in `src/shared/circuit.ts`.
- Existing component properties are represented as primitive values.
- The application already has standard SPICE model cards and external model
  include handling. Reuse these mechanisms where possible.

## Verilog-A execution path

Use OpenVAF as the first compiler integration target:

1. Import or author a `.va` source file.
2. Identify and validate the Verilog-A module name, terminal order, and
   parameter declarations.
3. Invoke the OpenVAF executable from the Electron main process (never from the
   renderer) with a managed input/output path.
4. Capture compiler stdout, stderr, exit status, and generated OSDI artifact.
5. Register the model only after compilation succeeds.
6. Load the generated OSDI file into ngspice using its supported
   `pre_osdi` mechanism before running the circuit analysis.
7. Instantiate the device in the netlist using the model's declared module and
   terminal order.
8. Surface compile and simulation diagnostics in the UI.

OpenVAF/ngspice compatibility and command-line details must be verified against
the versions bundled or detected by ASAP. Do not silently mark a model ready
when compilation or loading fails.

## Device library data contract

`src/shared/deviceModels.ts` introduces a simulator-independent record for:
model identity, source format, module/model name, managed source and compiled
paths, ordered terminals, parameters, status, and diagnostics.

The model library should eventually support:

- Verilog-A source models compiled to OSDI.
- Native SPICE `.model` and `.subckt` model files.
- User-defined symbols/pin layouts mapped to ordered model terminals.
- Model parameters overridden per schematic instance without modifying the
  library master.
- Versioning and provenance for imported or edited model files.

## Planned implementation sequence

### Milestone 1 — contracts and safe model storage
- [x] Add shared device-model types and metadata validation (`src/shared/deviceModels.ts`).
- [x] Add pure Verilog-A and SPICE header parser (`src/shared/verilogAParser.ts`).
- [x] Add managed import, persistence, auto-registered bundled OSDI models, export bundles, and deletion in the Electron main process (`src/main/deviceModelService.ts`).
- [x] Add unit tests for metadata, parser, and path traversal validation (`tests/simulation/test_device_models.ts`).

### Milestone 2 — Verilog-A compiler integration
- [x] Detect OpenVAF and report its version/availability (`getOpenvafStatus` / `getDeviceToolchainStatus`).
- [x] Compile `.va` files to OSDI in a controlled working directory with `shell: false`, timeout, and load verification.
- [x] Persist diagnostics and compilation status.
- [ ] Run live OpenVAF compile smoke test on a machine with OpenVAF installed.

### Milestone 3 — ngspice integration
- [x] Load OSDI artifacts via unquoted `pre_osdi` staged in `tmpDir` inside `.control` with explicit ASCII `write output.raw` (`src/main/spiceRunner.ts`).
- [x] Resolve model names and ordered terminals into generated netlists (`N`-prefixed instances in `src/renderer/src/utils/spiceNetlist.ts`).
- [x] Verify bundled `.osdi` models load and simulate in bundled `ngspice-44.2` (`r2_cmc`, `BSIMCMG`, `bsim480`/`bsim4va`, `PSPNQS103VA`, `asmhemt`, etc.).
- [x] Keep native SPICE model support working.

### Milestone 4 — application workflow
- [x] Add Device Models & Verilog-A Workbench modal (`src/renderer/src/components/DeviceModelsModal.tsx`) for import, edit, compile, characterize (Plotly I–V + metric extraction), and portable export.
- [x] Add `custom-device` dynamic multi-terminal schematic component (`src/renderer/src/components/schematic/SchematicNode.tsx`).
- [x] Wire toolbar button, placement handler, and AI Copilot integration (`src/renderer/src/App.tsx`, `src/main/aiRunner.ts`).
- [ ] Run `npm install && npm run build` and end-to-end Electron UI verification on the user's machine.

## Design constraints

- Do not execute compiler processes or accept arbitrary filesystem paths from
  the renderer.
- Keep model files in an ASAP-managed directory and validate relative paths.
- Treat imported Verilog-A as executable model source; do not compile or load
  it without explicit user action.
- Keep model definitions separate from schematic instances.
- Preserve existing schematic files and built-in component behaviour.
- Do not bundle a compiler binary until platform licensing, packaging, and
  distribution have been checked. Initially support a detected user-installed
  OpenVAF executable via configuration/PATH.
