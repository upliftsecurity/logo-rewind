// VTracer's WebAssembly glue, adapted from `pkg/vtracer_wasm.js` in
// @visioncortex/vtracer 1.0.0, which wasm-bindgen generated from VTracer
// (https://github.com/visioncortex/vtracer, MIT OR Apache-2.0; its MIT
// license is below). The package's own glue reads its .wasm file with
// Node's `fs`, so it runs in Node only. This one is handed the compiled
// module instead, so the browser and Node run the same code on the same
// file. The changes: its state lives in one instance rather than in the
// module, strings use the engine's own UTF-8 (the engine has no
// TextEncoder in its types), and it checks the module wants exactly the
// imports it gives, so a VTracer whose generated glue differs is refused
// rather than run. Only `vectorize_rgba` is exposed.
//
// VTracer's license:
//
// Copyright (c) 2024 TSANG, Hao Fung
//
// Permission is hereby granted, free of charge, to any
// person obtaining a copy of this software and associated
// documentation files (the "Software"), to deal in the
// Software without restriction, including without
// limitation the rights to use, copy, modify, merge,
// publish, distribute, sublicense, and/or sell copies of
// the Software, and to permit persons to whom the Software
// is furnished to do so, subject to the following
// conditions:
//
// The above copyright notice and this permission notice
// shall be included in all copies or substantial portions
// of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF
// ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED
// TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
// PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT
// SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
// CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
// OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR
// IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
// DEALINGS IN THE SOFTWARE.
import { decodeUtf8, encodeUtf8 } from '../export/utf8.ts';

/** VTracer's version, the one this glue was generated for. */
export const VTRACER_VERSION = '1.0.0';

/** A compiled WebAssembly module (`WebAssembly.Module`). Typed loosely: the engine has no DOM or Node types. */
export type WasmModule = object;

interface WasmImport {
  module: string;
  name: string;
  kind: string;
}

/** The parts of the WebAssembly API used here. */
interface WebAssemblyApi {
  Module: { imports(module: WasmModule): WasmImport[] };
  Instance: new (module: WasmModule, imports: Record<string, Record<string, unknown>>) => { exports: unknown };
}

interface ExternrefTable {
  get(index: number): unknown;
  set(index: number, value: unknown): void;
}

/** What VTracer's module exports. */
interface Exports {
  memory: { buffer: ArrayBuffer };
  vectorize_rgba(ptr: number, len: number, width: number, height: number, options: unknown): [number, number, number, number];
  __wbindgen_malloc(size: number, align: number): number;
  __wbindgen_free(ptr: number, size: number, align: number): void;
  __wbindgen_exn_store(index: number): void;
  __externref_table_alloc(): number;
  __externref_table_dealloc(index: number): void;
  __wbindgen_externrefs: ExternrefTable;
  __wbindgen_start(): void;
}

/** The module name VTracer's imports come from. */
const IMPORT_MODULE = './vtracer_wasm_bg.js';

export class VtracerLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VtracerLoadError';
  }
}

/** VTracer, instantiated from its compiled module. */
export interface VtracerWasm {
  /** Traces straight-alpha RGBA pixels (width × height × 4 bytes) and returns the SVG. Options as the npm package's `convertPixels` takes them. */
  vectorizeRgba(rgba: Uint8Array, width: number, height: number, options: Record<string, unknown>): string;
}

/** A string, as JavaScript shows a value in an error message (wasm-bindgen's debugString). */
function debugString(val: unknown): string {
  switch (typeof val) {
    case 'number':
    case 'boolean':
    case 'undefined':
      return `${val}`;
    case 'string':
      return JSON.stringify(val);
    case 'bigint':
      return `${val}n`;
    case 'symbol':
      return val.description !== undefined ? `Symbol(${val.description})` : 'Symbol';
    case 'function':
      return typeof val.name === 'string' && val.name !== '' ? `Function(${val.name})` : 'Function';
    case 'object': {
      if (val === null) return 'null';
      if (Array.isArray(val)) return '[' + Array.from(val, debugString).join(', ') + ']';
      if (val instanceof Error) return `${val.name}: ${val.message}\n${val.stack}`;
      const text = Object.prototype.toString.call(val);
      const className = /\[object ([^\]]+)\]/.exec(text)?.[1];
      if (className === undefined) return text;
      if (className === 'Object') {
        try {
          return 'Object(' + JSON.stringify(val) + ')';
        } catch {
          return 'Object';
        }
      }
      return className;
    }
    default:
      return String(val);
  }
}

/** Instantiates VTracer from its compiled module (`vtracer_wasm_bg.wasm` from @visioncortex/vtracer 1.0.0). */
export function instantiateVtracer(module: WasmModule): VtracerWasm {
  const api = (globalThis as unknown as { WebAssembly?: WebAssemblyApi }).WebAssembly;
  if (!api) throw new VtracerLoadError('This JavaScript runtime has no WebAssembly');

  let wasm: Exports;
  let bytes: Uint8Array | null = null;
  let view: DataView | null = null;
  /** The module's memory as bytes, made again once memory grows (growing replaces its buffer). */
  const memory = (): Uint8Array => {
    if (bytes === null || bytes.buffer !== wasm.memory.buffer) bytes = new Uint8Array(wasm.memory.buffer);
    return bytes;
  };
  const dataView = (): DataView => {
    if (view === null || view.buffer !== wasm.memory.buffer) view = new DataView(wasm.memory.buffer);
    return view;
  };
  const getString = (ptr: number, len: number): string => decodeUtf8(memory().subarray(ptr >>> 0, (ptr >>> 0) + len));
  /** Copies bytes into the module's memory; returns where and how many. */
  const passBytes = (data: ArrayLike<number>): [number, number] => {
    const ptr = wasm.__wbindgen_malloc(data.length, 1) >>> 0;
    memory().set(data, ptr);
    return [ptr, data.length];
  };
  const passString = (text: string): [number, number] => passBytes(encodeUtf8(text));
  /** Writes a pointer and length pair where the module asked for one. */
  const writeSlice = (at: number, [ptr, len]: [number, number]) => {
    dataView().setInt32((at >>> 0) + 4, len, true);
    dataView().setInt32(at >>> 0, ptr, true);
  };
  const addToExternrefTable = (value: unknown): number => {
    const index = wasm.__externref_table_alloc();
    wasm.__wbindgen_externrefs.set(index, value);
    return index;
  };
  const takeFromExternrefTable = (index: number): unknown => {
    const value = wasm.__wbindgen_externrefs.get(index);
    wasm.__externref_table_dealloc(index);
    return value;
  };
  /** A call whose exception the module catches: the exception goes to the module, and the call returns nothing. */
  const guarded =
    <A extends unknown[], R>(f: (...args: A) => R) =>
    (...args: A): R | undefined => {
      try {
        return f(...args);
      } catch (e) {
        wasm.__wbindgen_exn_store(addToExternrefTable(e));
        return undefined;
      }
    };
  const isLikeNone = (x: unknown) => x === undefined || x === null;
  const isInstance = (val: unknown, type: abstract new (...args: never[]) => unknown): boolean => {
    try {
      return val instanceof type;
    } catch {
      return false;
    }
  };

  // The imports wasm-bindgen generated, under the names it gave them.
  const imports: Record<string, unknown> = {
    __wbg_Error_208446807d0d1e30: (ptr: number, len: number) => Error(getString(ptr, len)),
    __wbg_Number_ff192a72a0dcdf6d: (val: unknown) => Number(val),
    __wbg_String_8564e559799eccda: (at: number, val: unknown) => writeSlice(at, passString(String(val))),
    __wbg___wbindgen_bigint_get_as_i64_11da4b52cd0aedef: (at: number, val: unknown) => {
      const v = typeof val === 'bigint' ? val : undefined;
      dataView().setBigInt64((at >>> 0) + 8, v ?? 0n, true);
      dataView().setInt32(at >>> 0, v === undefined ? 0 : 1, true);
    },
    __wbg___wbindgen_boolean_get_4f1baf9a00be3c74: (val: unknown) => (typeof val === 'boolean' ? (val ? 1 : 0) : 0xffffff),
    __wbg___wbindgen_debug_string_f249a2a76caa9a55: (at: number, val: unknown) => writeSlice(at, passString(debugString(val))),
    __wbg___wbindgen_in_3f58a9d3b3a7eed2: (key: unknown, obj: unknown) => (key as PropertyKey) in (obj as object),
    __wbg___wbindgen_is_bigint_5fa10641e039d3ef: (val: unknown) => typeof val === 'bigint',
    __wbg___wbindgen_is_function_741ff2bb612836f5: (val: unknown) => typeof val === 'function',
    __wbg___wbindgen_is_null_c22311b1cc228e3a: (val: unknown) => val === null,
    __wbg___wbindgen_is_object_8b968c3ab8e96595: (val: unknown) => typeof val === 'object' && val !== null,
    __wbg___wbindgen_is_undefined_be5b34249ff1fc15: (val: unknown) => val === undefined,
    __wbg___wbindgen_jsval_eq_38d7bfbe4cc84039: (a: unknown, b: unknown) => a === b,
    // Loose equality, as the generated glue has it.
    __wbg___wbindgen_jsval_loose_eq_b2f214e2e4b30e36: (a: unknown, b: unknown) => a == b,
    __wbg___wbindgen_number_get_934b640d0889af78: (at: number, val: unknown) => {
      const v = typeof val === 'number' ? val : undefined;
      dataView().setFloat64((at >>> 0) + 8, v ?? 0, true);
      dataView().setInt32(at >>> 0, isLikeNone(v) ? 0 : 1, true);
    },
    __wbg___wbindgen_string_get_7ce8eee7fd327545: (at: number, val: unknown) =>
      writeSlice(at, typeof val === 'string' ? passString(val) : [0, 0]),
    __wbg___wbindgen_throw_4c88d8bf264fd984: (ptr: number, len: number) => {
      throw new Error(getString(ptr, len));
    },
    __wbg_call_40b008ba32f73991: guarded((f: unknown, self: unknown) => (f as (this: unknown) => unknown).call(self)),
    __wbg_done_57e08d0be6e30c02: (val: unknown) => (val as { done: unknown }).done,
    __wbg_get_635eea311fa1a291: guarded((obj: unknown, key: unknown) => Reflect.get(obj as object, key as PropertyKey)),
    __wbg_get_unchecked_e6325ad374eff861: (obj: unknown, index: number) => (obj as unknown[])[index >>> 0],
    __wbg_get_with_ref_key_fc601247060b7204: (obj: unknown, key: unknown) => (obj as Record<PropertyKey, unknown>)[key as PropertyKey],
    __wbg_instanceof_ArrayBuffer_12cdaa4161423e6b: (val: unknown) => isInstance(val, ArrayBuffer),
    __wbg_instanceof_Uint8Array_d7aeb0dcb3108fea: (val: unknown) => isInstance(val, Uint8Array),
    __wbg_isArray_bcf1376d0d732d08: (val: unknown) => Array.isArray(val),
    __wbg_isSafeInteger_1a35ba4d31e71d38: (val: unknown) => Number.isSafeInteger(val),
    __wbg_iterator_e4c5e8f68ada7b58: () => Symbol.iterator,
    __wbg_length_186163212ffe79c3: (val: unknown) => (val as { length: unknown }).length,
    __wbg_length_b03a0fabb109b1e9: (val: unknown) => (val as { length: unknown }).length,
    __wbg_new_13de428334042d26: (val: unknown) => new Uint8Array(val as ArrayBuffer),
    __wbg_next_178c1651c11432b3: (val: unknown) => (val as { next: unknown }).next,
    __wbg_next_af5ac6a08bb0a717: guarded((val: unknown) => (val as { next(): unknown }).next()),
    __wbg_prototypesetcall_13162965d1fe7aa3: (ptr: number, len: number, src: unknown) =>
      memory()
        .subarray(ptr >>> 0, (ptr >>> 0) + len)
        .set(src as ArrayLike<number>),
    __wbg_value_e0f328965e184931: (val: unknown) => (val as { value: unknown }).value,
    // Cast intrinsic for `Ref(String) -> Externref`.
    __wbindgen_generic_0000000000000001: (ptr: number, len: number) => getString(ptr, len),
    // Cast intrinsic for `U64 -> Externref`.
    __wbindgen_generic_0000000000000002: (val: bigint) => BigInt.asUintN(64, val),
    __wbindgen_init_externref_table: () => {
      const table = wasm.__wbindgen_externrefs;
      table.set(0, undefined);
      table.set(1024, undefined);
      table.set(1025, null);
      table.set(1026, true);
      table.set(1027, false);
    },
  };

  const wanted = api.Module.imports(module);
  const given = new Set(Object.keys(imports));
  const differ =
    wanted.length !== given.size || wanted.some((i) => i.module !== IMPORT_MODULE || i.kind !== 'function' || !given.has(i.name));
  if (differ) {
    throw new VtracerLoadError(
      `This WebAssembly module isn't VTracer ${VTRACER_VERSION} as @visioncortex/vtracer ${VTRACER_VERSION} builds it: the engine's loader for it is made for that build only`,
    );
  }
  wasm = new api.Instance(module, { [IMPORT_MODULE]: imports }).exports as Exports;
  wasm.__wbindgen_start();

  return {
    vectorizeRgba(rgba, width, height, options) {
      if (rgba.length !== width * height * 4) throw new RangeError(`${width} × ${height} pixels need ${width * height * 4} bytes, not ${rgba.length}`);
      const [ptr, len] = passBytes(rgba);
      const ret = wasm.vectorize_rgba(ptr, len, width, height, options);
      if (ret[3]) {
        // VTracer throws some errors as plain strings.
        const error = takeFromExternrefTable(ret[2]);
        throw error instanceof Error ? error : new Error(`VTracer: ${String(error)}`);
      }
      try {
        return getString(ret[0], ret[1]);
      } finally {
        wasm.__wbindgen_free(ret[0], ret[1], 1);
      }
    },
  };
}
