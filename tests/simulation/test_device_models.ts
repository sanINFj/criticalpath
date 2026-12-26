/**
 * Unit tests for ASAP Verilog-A / SPICE device model contracts and parsers.
 * Run with: npx --yes esbuild tests/simulation/test_device_models.ts --bundle --platform=node --format=esm | node --input-type=module
 */

import assert from 'node:assert/strict'
import {
  formatModelParameters,
  getOrderedDeviceTerminals,
  isSafeRelativeModelPath,
  sanitizeModelId,
  validateDeviceModel,
  type DeviceModelRecord
} from '../../src/shared/deviceModels'
import {
  DEFAULT_VERILOG_A_TEMPLATE,
  MOSFET_VERILOG_A_TEMPLATE,
  parseSpiceModelSource,
  parseVerilogASource
} from '../../src/shared/verilogAParser'

// 1. Safe relative path validation
assert.equal(isSafeRelativeModelPath('my-model/device.va'), true)
assert.equal(isSafeRelativeModelPath('bsim480.osdi'), true)
assert.equal(isSafeRelativeModelPath('/etc/passwd'), false)
assert.equal(isSafeRelativeModelPath('\\Windows\\System32\\a.va'), false)
assert.equal(isSafeRelativeModelPath('C:\\Users\\test\\a.va'), false)
assert.equal(isSafeRelativeModelPath('../escape.va'), false)
assert.equal(isSafeRelativeModelPath('sub/../../escape.va'), false)
assert.equal(isSafeRelativeModelPath('bad\npath.va'), false)
assert.equal(isSafeRelativeModelPath('bad\0path.va'), false)
assert.equal(isSafeRelativeModelPath('   '), false)

// 2. Metadata validation
const validVaModel: DeviceModelRecord = {
  id: 'custom-nmos',
  name: 'Custom NMOS',
  format: 'verilog-a',
  modelName: 'custom_nmos',
  sourcePath: 'custom-nmos/custom_nmos.va',
  compiledPath: 'custom-nmos/custom_nmos.osdi',
  terminals: [
    { id: 's', name: 'S', order: 2 },
    { id: 'd', name: 'D', order: 0 },
    { id: 'b', name: 'B', order: 3 },
    { id: 'g', name: 'G', order: 1 }
  ],
  parameters: [
    { name: 'Vth', value: 0.45 },
    { name: 'Kp', value: '200e-6' }
  ],
  status: 'ready',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z'
}
assert.equal(validateDeviceModel(validVaModel).valid, true)
assert.deepEqual(
  getOrderedDeviceTerminals(validVaModel).map((t) => t.id),
  ['d', 'g', 's', 'b']
)

// Reject ready Verilog-A model without compiled OSDI
const missingOsdi = { ...validVaModel, compiledPath: undefined }
assert.equal(validateDeviceModel(missingOsdi).valid, false)

// Reject path traversal
const traversal = { ...validVaModel, sourcePath: '../evil.va' }
assert.equal(validateDeviceModel(traversal).valid, false)

// Reject duplicate terminal order
const dupOrder = {
  ...validVaModel,
  terminals: [
    { id: 'd', name: 'D', order: 0 },
    { id: 'g', name: 'G', order: 0 }
  ]
}
assert.equal(validateDeviceModel(dupOrder).valid, false)

// Reject invalid module name & duplicate parameter
const badName = { ...validVaModel, modelName: '123-bad' }
assert.equal(validateDeviceModel(badName).valid, false)
const dupParam = {
  ...validVaModel,
  parameters: [
    { name: 'Vth', value: 0.4 },
    { name: 'Vth', value: 0.5 }
  ]
}
assert.equal(validateDeviceModel(dupParam).valid, false)

// 3. Verilog-A source parser
const parsedRes = parseVerilogASource(DEFAULT_VERILOG_A_TEMPLATE)
assert.equal(parsedRes.modelName, 'custom_resistor')
assert.deepEqual(
  parsedRes.terminals.map((t) => t.id),
  ['p', 'n']
)
assert.equal(parsedRes.parameters.length, 3)
assert.equal(parsedRes.parameters[0].name, 'R')
assert.equal(parsedRes.parameters[0].value, 1000)

const parsedMos = parseVerilogASource(MOSFET_VERILOG_A_TEMPLATE)
assert.equal(parsedMos.modelName, 'custom_nmos')
assert.deepEqual(
  parsedMos.terminals.map((t) => t.id),
  ['d', 'g', 's', 'b']
)
assert.equal(parsedMos.parameters.length, 5)
assert.equal(parsedMos.parameters[1].name, 'Kp')
assert.equal(parsedMos.parameters[1].value, 200e-6)

// Comments containing fake module declarations must be ignored
const withComments = `
// module fake_mod(x, y);
/* module also_fake(a); */
module real_mod(in_p, out_n);
  parameter real gain = 2.5;
endmodule
`
const parsedComment = parseVerilogASource(withComments)
assert.equal(parsedComment.modelName, 'real_mod')
assert.deepEqual(
  parsedComment.terminals.map((t) => t.id),
  ['in_p', 'out_n']
)

// 4. SPICE parser (.model with continuation lines & .subckt)
const spiceModel = `
* Sample BSIM3 model
.model NMOS_180N NMOS (
+ Level = 8
+ Vth0 = 0.40
+ U0 = 450
+ )
`
const parsedSpice = parseSpiceModelSource(spiceModel)
assert.equal(parsedSpice.modelName, 'NMOS_180N')
assert.equal(parsedSpice.spiceKind, 'model')
assert.deepEqual(
  parsedSpice.terminals.map((t) => t.id),
  ['d', 'g', 's', 'b']
)
assert.equal(parsedSpice.parameters.length, 3)

const spiceSub = `
.subckt my_amp inp inn out vdd vss PARAMS: gain=10
.ends my_amp
`
const parsedSub = parseSpiceModelSource(spiceSub)
assert.equal(parsedSub.modelName, 'my_amp')
assert.equal(parsedSub.spiceKind, 'subckt')
assert.deepEqual(
  parsedSub.terminals.map((t) => t.id),
  ['inp', 'inn', 'out', 'vdd', 'vss']
)
assert.equal(parsedSub.parameters[0].name, 'gain')

// 5. Helpers
assert.equal(sanitizeModelId('My Custom FinFET.va'), 'my-custom-finfet')
assert.equal(formatModelParameters({ Vth: 0.45, 'bad-key': 1, W: '1e-6' }), 'Vth=0.45 W=1e-6')

console.log('ALL DEVICE MODEL & PARSER TESTS PASSED')
