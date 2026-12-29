/** Strom ganz einsammeln — Downloads liefern ihren Inhalt in Stücken (lib/download.ts). */
export async function collect(chunks: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  for await (const c of chunks) parts.push(c);
  return Buffer.concat(parts);
}
