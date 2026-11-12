import compression from "compression";

/** Compress ordinary responses, but never buffer live event streams. */
export function createResponseCompression() {
  return compression({
    threshold: 1024,
    filter(req, res) {
      const contentType = String(res.getHeader("Content-Type") ?? "");
      if (contentType.toLowerCase().startsWith("text/event-stream")) return false;
      return compression.filter(req, res);
    },
  });
}
