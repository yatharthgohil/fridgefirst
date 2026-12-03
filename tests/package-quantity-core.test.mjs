import assert from 'node:assert/strict';
import test from 'node:test';
import './helpers/register-ts-paths.mjs';
const { convertPackageQuantity } = await import('../src/features/pantry/package-quantity-core.ts');
for (const [packages, amountPerPackage, unit, quantity] of [['1','12','item','12'],['2','6','item','12'],['2','500','g','1000'],['6','330','mL','1980'],['0.5','12','item','6'],['.5','12','item','6'],['0.125','8','L','1'],['1','999999.999','g','999999.999']]) {
  test(`${packages} packages of ${amountPerPackage} ${unit}`, () => {
    assert.deepEqual(convertPackageQuantity({ packages, amountPerPackage, unit }), { kind: 'success', quantity, unit });
  });
}
for (const input of [
  {packages:'',amountPerPackage:'12',unit:'item'},
  {packages:'0',amountPerPackage:'12',unit:'item'},
  {packages:'-1',amountPerPackage:'12',unit:'item'},
  {packages:'1e2',amountPerPackage:'12',unit:'item'},
  {packages:'1',amountPerPackage:'0.0001',unit:'g'},
  {packages:'0.001',amountPerPackage:'0.001',unit:'g'},
  {packages:'0.333',amountPerPackage:'0.5',unit:'L'},
  {packages:'2',amountPerPackage:'999999.999',unit:'g'},
  {packages:'1',amountPerPackage:'12',unit:'carton'},
]) test(`rejects ${JSON.stringify(input)}`, () => assert.equal(convertPackageQuantity(input).kind, 'error'));
