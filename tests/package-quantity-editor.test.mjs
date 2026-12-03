import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import './helpers/register-ts-paths.mjs';
const core = await import('../src/features/pantry/pantry-form-core.ts');
const packageCore = await import('../src/features/pantry/package-quantity-core.ts');
const { PantryApiError } = await import('../src/features/pantry/pantry-api.ts');
const scanCore = await import('../src/features/scans/scan-core.ts');
const common = await import('../src/contracts/common.ts');
const scanContracts = await import('../src/contracts/scans.ts');
function mount(file, name, props) {
  let cursor = 0;
  const states = [];
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useId: () => 'test',
    useRef: initial => ({ current: initial }),
    useEffect: effect => { effect(); },
    useState(initial) {
      const i = cursor++;
      if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial;
      return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value; }];
    },
  };
  const source = readFileSync(new URL(`../src/features/pantry/${file}`, import.meta.url), 'utf8');
  const code = ts.transpileModule(`${source}\nexport { ${name} };`, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
  const compiled = { exports: {} };
  vm.runInNewContext(code, { module: compiled, exports: compiled.exports, Error, window: {}, localStorage: { getItem: () => '11111111-1111-4111-8111-111111111111', setItem() {}, removeItem() {} }, require(specifier) {
    if (specifier === 'react') return React;
    if (specifier === '@/components') return { Modal: 'Modal', Button: 'Button', Icon: 'Icon' };
    if (specifier === '@/contracts/common') return common;
    if (specifier === '@/contracts/scans') return scanContracts;
    if (specifier === '@/lib/supabase/client') return { createClient() { throw new Error('No storage calls expected'); } };
    if (specifier === './scan-api') return {};
    if (specifier === './scan-core') return scanCore;
    if (specifier === './package-quantity-core') return packageCore;
    if (specifier.endsWith('/package-quantity-editor')) return { PackageQuantityEditor: 'PackageQuantityEditor' };
    if (specifier === './pantry-form-core') return core;
    if (specifier === './pantry-api') return { PantryApiError };
    if (specifier === './types') return { formatUnit: unit => unit };
    if (specifier.endsWith('.css')) return {};
    throw new Error(`Unexpected import ${specifier}`);
  } });
  return { render() { cursor = 0; return compiled.exports[name](props); } };
}
const nodes = tree => tree && typeof tree === 'object' ? [tree, ...(tree.props?.children || []).flat(Infinity).flatMap(nodes)] : [];
const find = (render, predicate) => nodes(render()).find(predicate);
const change = (editor, suffix, value) => find(editor.render, node => node.props.id?.endsWith(suffix)).props.onChange({ target: { value } });
const apply = editor => find(editor.render, node => node.type === 'Button').props.onClick();
const item = { id: '00000000-0000-4000-8000-000000000001', name: 'Eggs', quantity: '1', unit: 'bag', location: 'Fridge', addedOn: '2026-11-17', notes: null, version: 1 };
for (const mode of ['add', 'edit']) test(`${mode} package contents update visible fields atomically and persist only on Save`, async () => {
  const requests = [];
  const modal = mount('pantry-form-modal.tsx', 'PantryFormModalBody', { mode, item, onClose() {}, onSubmitAdd: async request => requests.push(request), onSubmitEdit: async (_id, request) => requests.push(request) });
  if (mode === 'add') find(modal.render, node => node.props.name === 'name').props.onChange({target:{value:'Eggs'}});
  const editorProps = find(modal.render, node => node.type === 'PackageQuantityEditor').props;
  const editor = mount('package-quantity-editor.tsx', 'PackageQuantityEditor', editorProps);
  assert.equal(find(editor.render, node => node.props.id?.endsWith('-packages')).props.value, '1');
  change(editor, '-amount', '12');
  assert.equal(requests.length, 0);
  apply(editor);
  assert.equal(requests.length, 0);
  assert.equal(find(modal.render, node => node.props.name === 'quantity').props.value, '12');
  assert.equal(find(modal.render, node => node.props.name === 'unit').props.value, 'item');
  assert.equal(find(editor.render, node => node.props.id?.endsWith('-amount')).props.value, '');
  apply(editor);
  assert.equal(find(modal.render, node => node.props.name === 'quantity').props.value, '12');
  await find(modal.render, node => node.type === 'form').props.onSubmit({preventDefault(){}});
  assert.equal(requests.length, 1);
  const fields = mode === 'add' ? requests[0] : requests[0].changes;
  assert.equal(fields.quantity, 12);
  assert.equal(fields.unit, 'item');
});
test('invalid or disabled package conversion never updates the parent', () => {
  const totals = [];
  const props = { onApply: total => totals.push(total), disabled: false };
  const editor = mount('package-quantity-editor.tsx', 'PackageQuantityEditor', props);
  change(editor, '-amount', '0.0001');
  apply(editor);
  assert.equal(totals.length, 0);
  assert.ok(find(editor.render, node => node.props.role === 'alert'));
  change(editor, '-amount', '12');
  props.disabled = true;
  apply(editor);
  assert.equal(totals.length, 0);
  assert.equal(find(editor.render, node => node.type === 'fieldset').props.disabled, true);
});
test('scan review package contents update both fields and persist only on Confirm', async () => {
  const scan = { id: '11111111-1111-4111-8111-111111111111', version: 2, status: 'review', proposals: [{ id:'22222222-2222-4222-8222-222222222222', name:'Eggs', quantity:1, unit:'bag', storageLocation:'Fridge', confidence:'high', imageIndex:0, warnings:[] }] };
  const requests = [];
  const flow = mount('../scans/scan-flow.tsx', 'ScanFlow', { ownerId:'owner', onClose(){}, onConfirmed(){}, api: { get:async()=>scan, confirm:async(_id,request)=>{requests.push(request); return {items:[{}]};} } });
  find(flow.render, node=>node.type==='Button' && node.props.children.flat(Infinity).includes('Resume scan')).props.onClick();
  await new Promise(resolve=>setImmediate(resolve));
  const editor = mount('package-quantity-editor.tsx', 'PackageQuantityEditor', find(flow.render,node=>node.type==='PackageQuantityEditor').props);
  change(editor,'-amount','12');
  apply(editor);
  assert.equal(requests.length,0);
  assert.equal(find(flow.render,node=>node.props['aria-label']==='Quantity for Eggs').props.value,'12');
  assert.equal(find(flow.render,node=>node.props['aria-label']==='Unit for Eggs').props.value,'item');
  find(flow.render,node=>node.type==='Button' && node.props.children.flat(Infinity).includes('Confirm selected groceries')).props.onClick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests.length,1);
  assert.equal(requests[0].items[0].fields.quantity,12);
  assert.equal(requests[0].items[0].fields.unit,'item');
});
