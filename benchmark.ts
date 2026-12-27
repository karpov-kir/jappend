import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { jappend, newJappendWriter } from "./src/jappend.js";

const initialEntryCount = 200000;
const entryCountToWrite = 50000;

const type = process.argv[2];

if (!type) {
  throw new Error(
    "Type argument is required. Use: default | library | buffer | infinite-buffer. Usage: bun performance.ts <type>.",
  );
}

type Entry = {
  test1: number[];
  test2: string;
};

function createEntry(i: number): Entry {
  return { test1: [i], test2: i.toString().repeat(1000) };
}

async function createBigJsonFile() {
  const data = [];
  for (let i = 0; i < initialEntryCount; i++) {
    data.push(createEntry(i));
  }

  await fs.writeFile(bigJsonFilePath, JSON.stringify(data, null, 2));
}

async function verifyBigJsonFile() {
  if (!(await fs.exists(bigJsonFilePath))) {
    throw new Error(`File ${bigJsonFilePath} does not exist.`);
  }

  const data = JSON.parse(await fs.readFile(bigJsonFilePath, "utf-8")) as Entry[];
  if (!Array.isArray(data)) {
    throw new Error(`Data in ${bigJsonFilePath} is not an array.`);
  }

  if (data.length !== initialEntryCount + entryCountToWrite) {
    throw new Error(
      `Expected ${initialEntryCount + entryCountToWrite} entries, but found ${data.length} in ${bigJsonFilePath}.`,
    );
  }
}

function* newEntries() {
  for (let i = initialEntryCount; i < initialEntryCount + entryCountToWrite; i++) {
    yield createEntry(i);
  }
}

async function appendBigJsonFileDefault() {
  const existingData = JSON.parse(await fs.readFile(bigJsonFilePath, "utf-8")) as Entry[];
  await fs.writeFile(bigJsonFilePath, JSON.stringify([...existingData, ...newEntries()], null, 2));
}

async function appendBigJsonFileUsingJappend() {
  for (const entry of newEntries()) await jappend(bigJsonFilePath, entry);
}

const bufferFlushThreshold = 10000;

async function appendBuffered(mode: "buffer" | "infinite-buffer" | "fire-and-forget") {
  const writer = newJappendWriter(bigJsonFilePath, {
    bufferFlushThreshold: mode === "infinite-buffer" ? Infinity : bufferFlushThreshold,
    suppressThresholdFlushErrors: mode === "fire-and-forget",
  });

  for (const entry of newEntries()) {
    if (mode === "fire-and-forget") void writer.append(entry);
    else await writer.append(entry);
  }
  await writer.flush();
}

async function benchmark(label: string, fn: () => Promise<void>) {
  console.log("------");
  console.log(`Starting benchmark: ${label}`);

  console.log(`Creating a big JSON file with ${initialEntryCount} entries`);
  await createBigJsonFile();

  Bun.gc(true);

  const memoryBefore = process.memoryUsage().heapUsed;

  performance.mark("start");
  console.log(`Writing ${entryCountToWrite} entries to the big JSON file`);
  await fn();
  performance.mark("end");

  const memoryAfter = process.memoryUsage().heapUsed;
  const memoryDiffMb = ((memoryAfter - memoryBefore) / 1024 / 1024).toFixed(2);

  await verifyBigJsonFile();

  console.log("Verification of the big JSON file completed successfully");

  console.log(`Time taken: ${performance.measure(label, "start", "end").duration.toFixed(2)} ms`);
  console.log(`Memory change: ${memoryDiffMb} MB`);
}

const directory = await fs.mkdtemp(path.join(tmpdir(), "jappend-benchmark-"));
const bigJsonFilePath = path.join(directory, "bigJsonFile.json");
try {
  if (type === "default" || type === "all") {
    await benchmark(
      "Writing to a big JSON file at once using `JSON.stringify`",
      appendBigJsonFileDefault,
    );
  }

  if (type === "library" || type === "all") {
    await benchmark(
      "Writing to a big file line by line using `jappend`",
      appendBigJsonFileUsingJappend,
    );
  }

  for (const mode of ["fire-and-forget", "buffer", "infinite-buffer"] as const) {
    if (type === mode || type === "all") {
      const bufferSize = mode === "infinite-buffer" ? "" : `, ${bufferFlushThreshold}-entry buffer`;
      await benchmark(`JappendWriter (${mode}${bufferSize})`, () => appendBuffered(mode));
    }
  }
} finally {
  await fs.rm(directory, { recursive: true });
}
