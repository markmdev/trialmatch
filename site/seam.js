const encoder = new TextEncoder();

export function byteSize(data) {
  if (data === undefined || data === null) return 0;
  if (typeof data === "string") return encoder.encode(data).length;
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) return data.byteLength;
  if (typeof Blob !== "undefined" && data instanceof Blob) return data.size;
  return encoder.encode(JSON.stringify(data) ?? "").length;
}

export function createSeam(frameWindow) {
  const counts = { messages: 0, bytes: 0, posts: 0, offers: 0 };
  return {
    counts,
    receive(event) {
      if (!event.source || event.source !== frameWindow()) return false;
      counts.messages += 1;
      counts.bytes += Math.max(1, byteSize(event.data));
      return true;
    },
    post(payload) {
      counts.posts += 1;
      counts.offers = payload.offers.length;
    },
  };
}
