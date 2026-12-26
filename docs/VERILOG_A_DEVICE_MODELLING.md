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
- [x] Add shared device-model types and metadata validation.
- [ ] Add managed import, persistence, and deletion in the Electron main process.
- [ ] Add unit tests for metadata and path validation.

### Milestone 2 — Verilog-A compiler integration
- [ ] Detect OpenVAF and report its version/availability.
- [ ] Compile `.va` files to OSDI in a controlled working directory.
- [ ] Persist diagnostics and compilation status.
- [ ] Add a small known-good Verilog-A test model and compile smoke test.

### Milestone 3 — ngspice integration
- [ ] Load OSDI artifacts before circuit analysis.
- [ ] Resolve model names and ordered terminals into generated netlists.
- [ ] Verify DC operating point, DC sweep, and transient analyses with a test
      circuit.
- [ ] Keep native SPICE model support working.

### Milestone 4 — application workflow
- [ ] Add a Device Models workspace for import, edit, compile, and inspect.
- [ ] Add custom devices to the existing component library.
- [ ] Map schematic pins and instance parameters to the selected model.
- [ ] Show compilation and simulation errors with actionable diagnostics.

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
