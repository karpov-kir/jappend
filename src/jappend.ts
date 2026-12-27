import { JappendWriter, type WriterOptions } from "./JappendWriter.js";

export interface JappendOptions extends Pick<
  WriterOptions,
  "pretty" | "initArray" | "indent" | "fileOpen"
> {}

/**
 * Appends one entry to the array in `filePath`. Each call opens and closes the file.
 * For many writes, use {@link newJappendWriter} to batch entries.
 * A close error can follow a successful append. Retrying can duplicate the entry.
 */
export async function jappend(
  filePath: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  newData: any,
  { pretty, initArray, indent, fileOpen }: JappendOptions = {},
): Promise<void> {
  const jappendWriter = new JappendWriter(filePath, {
    pretty,
    initArray,
    indent,
    fileOpen,
  });

  await jappendWriter.append(newData);
}

/**
 * Returns a {@link JappendWriter} that buffers entries for `filePath` and writes them in batches.
 * Throws when `filePath` is blank or an option is out of range.
 */
export function newJappendWriter(filePath: string, options: WriterOptions = {}): JappendWriter {
  return new JappendWriter(filePath, options);
}
