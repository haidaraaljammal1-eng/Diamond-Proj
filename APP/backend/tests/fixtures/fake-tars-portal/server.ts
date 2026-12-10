import http from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";

export type FakePortalMode = "normal" | "geo-block" | "slow" | "ui-changed";

export interface FakeTarsPortalServer {
  baseUrl: string;
  close(): Promise<void>;
  setMode(mode: FakePortalMode): void;
}

export function startFakeTarsPortal(): Promise<FakeTarsPortalServer> {
  let mode: FakePortalMode = "normal";
  const pagesDir = path.join(__dirname, "pages");

  const server = http.createServer(async (req, res) => {
    if (mode === "slow") {
      await new Promise((r) => setTimeout(r, 200));
    }
    const url = req.url ?? "/";
    if (url.startsWith("/geo")) {
      if (mode === "geo-block") {
        res.writeHead(403);
        res.end("blocked");
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ countryCode: "AE" }));
      return;
    }
    if (url === "/geo-foreign") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ countryCode: "US" }));
      return;
    }
    const file =
      url === "/otp"
        ? "otp.html"
        : url === "/home"
          ? "home.html"
          : url === "/contract"
            ? "contract-form.html"
            : url === "/fines"
              ? "fines.html"
              : "login.html";
    const html = readFileSync(path.join(pagesDir, file), "utf8");
    res.writeHead(200, { "content-type": "text/html" });
    res.end(mode === "ui-changed" ? "<html><body>changed</body></html>" : html);
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        setMode(m: FakePortalMode) {
          mode = m;
        },
        close: () =>
          new Promise((done, err) => {
            server.close((e) => (e ? err(e) : done()));
          }),
      });
    });
  });
}