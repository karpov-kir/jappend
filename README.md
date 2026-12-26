# `jappend`

A Node.js library that appends JSON-serializable values to a JSON-array file without loading the full file into memory.

[![CI](https://github.com/karpov-kir/jappend/actions/workflows/ci.yml/badge.svg)](https://github.com/karpov-kir/jappend/actions/workflows/ci.yml)
[![MIT License](https://img.shields.io/badge/license-MIT-brightgreen.svg)](https://opensource.org/licenses/MIT)
[![npm version](https://img.shields.io/npm/v/jappend)](https://www.npmjs.com/package/jappend)
[![npm dm](https://img.shields.io/npm/dm/jappend.svg)](https://www.npmjs.com/package/jappend)
[![npm dt](https://img.shields.io/npm/dt/jappend.svg)](https://www.npmjs.com/package/jappend)

## Install

```sh
npm install jappend
```

## Use

```ts
import { jappend, newJappendWriter } from "jappend";

await jappend("data.json", { id: 1 });

const writer = newJappendWriter("data.json", { bufferFlushThreshold: 1_000 });
await writer.append({ id: 2 });
await writer.flush({ shutdown: true });
```

`jappend` opens and closes the file for each value. `newJappendWriter` buffers values. Call `flush({ shutdown: true })` when writing ends. Later `append` calls drop their data.

Use only one writer per file at a time.

A writer keeps failed and unwritten batches buffered. If a write fails after changing part of the file, inspect the file before retrying with `flush()`. A close error can occur after a successful write. Submitting those entries again can duplicate them.

An explicit `flush` rejects on error. `suppressThresholdFlushErrors` sends errors from threshold-triggered flushes that `append` starts to `logger`.

Set `pretty` and `indent` to format output. Set `initArray` to `false` to reject missing or empty files. A custom `fileOpen` must open a positioned read-write handle outside append mode. With `initArray` enabled, it receives `O_RDWR | O_CREAT`. With `initArray` disabled, it receives `r+`. If a write fails before changing any bytes, the array stays valid.

The source declarations list the API options. [`jappend` options](https://github.com/karpov-kir/jappend/blob/main/src/jappend.ts) [Writer options](https://github.com/karpov-kir/jappend/blob/main/src/JappendWriter.ts)

## Testing Your Code

```ts
import { jappend } from "jappend";
import { InMemoryFileHandle } from "jappend/dist/tests/InMemoryFileHandle.js";

const fileHandle = new InMemoryFileHandle();

await jappend("data.json", { id: 1 }, { fileOpen: async () => fileHandle });
console.log(fileHandle.content);
```

Return `fileHandle` from `fileOpen` to test without disk I/O. Its `content` property holds the file content.

## Development

```sh
mise run setup
mise run check
bun run benchmark
```
