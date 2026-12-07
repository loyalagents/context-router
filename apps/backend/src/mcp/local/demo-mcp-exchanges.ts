const MAX_PAIR_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 8 * MAX_PAIR_BYTES;
const MAX_ENTRIES = 50;
type Pair = { available: true; request: string; response: string } | { available: false; reason: 'too-large' };

/** Bounded presentation evidence for one admitted demo process. Never persisted. */
export class DemoMcpExchanges {
  private readonly entries = new Map<string, { pair: Pair; bytes: number }>();
  private bytes = 0;
  constructor(private readonly historyExists: (clientKey: string, correlationId: string) => Promise<boolean>) {}
  private key(clientKey: string, correlationId: string) { return `${clientKey}:${correlationId}`; }
  private remove(key: string) {
    this.bytes -= this.entries.get(key)?.bytes ?? 0;
    this.entries.delete(key);
  }
  record(clientKey: string, correlationId: string, request: string, response: string): void {
    const key = this.key(clientKey, correlationId);
    this.remove(key);
    const bytes = request.length + response.length > MAX_PAIR_BYTES ? MAX_PAIR_BYTES + 1 :
      Buffer.byteLength(request, 'utf8') + Buffer.byteLength(response, 'utf8');
    const entry = bytes > MAX_PAIR_BYTES
      ? { pair: { available: false as const, reason: 'too-large' as const }, bytes: 0 }
      : { pair: { available: true as const, request, response }, bytes };
    while (this.entries.size >= MAX_ENTRIES || this.bytes + entry.bytes > MAX_TOTAL_BYTES)
      this.remove(this.entries.keys().next().value!);
    this.entries.set(key, entry); this.bytes += entry.bytes;
  }
  async read(clientKey: string, correlationId: string) {
    const key = this.key(clientKey, correlationId), entry = this.entries.get(key);
    if (entry && await this.historyExists(clientKey, correlationId)) {
      // A lookup may yield while newer captures evict this entry.
      if (this.entries.get(key) === entry) return { ...entry.pair };
    } else if (entry) this.remove(key);
    return { available: false as const, reason: 'not-captured' as const };
  }
}
