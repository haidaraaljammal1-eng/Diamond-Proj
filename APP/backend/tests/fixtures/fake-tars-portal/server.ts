import http from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { buildSalikTripXlsx } from "tests/fixtures/fake-tars-portal/build-salik-xlsx";
import { enableTestPortalBaseUrl } from "tests/helpers/portal-test-base-url";

export type FakePortalMode = "normal" | "geo-block" | "slow" | "session-expired" | "ui-changed";

export interface FakeTarsPortalServer {
  baseUrl: string;
  close(): Promise<void>;
  setMode(mode: FakePortalMode): void;
  setSalikRows(rows: Array<{
    date: string;
    time: string;
    plate: string;
    gate: string;
    direction: string;
    amount: number;
  }>): void;
}

export function startFakeTarsPortal(port=0): Promise<FakeTarsPortalServer> {
  let mode: FakePortalMode = "normal";
  const pagesDir = path.join(__dirname, "pages");
  let salikRows = [
    {
      date: "15/06/2026",
      time: "14:30:00",
      plate: "DUBAI A 91743",
      gate: "Al Maktoum",
      direction: "N",
      amount: 4,
    },
  ];

  const server = http.createServer(async (req, res) => {
    if (mode === "slow") {
      await new Promise((r) => setTimeout(r, 200));
    }
    const rawUrl = req.url ?? "/";
    const pathname = rawUrl.split("?")[0] ?? "/";
    if (pathname.startsWith("/geo")) {
      if (mode === "geo-block") {
        res.writeHead(403);
        res.end("blocked");
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ countryCode: "AE" }));
      return;
    }
    if (pathname === "/geo-foreign") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ countryCode: "US" }));
      return;
    }
    if (pathname === "/salik-export") {
      const buffer = await buildSalikTripXlsx(salikRows);
      res.writeHead(200, {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": 'attachment; filename="trips.xlsx"',
      });
      res.end(buffer);
      return;
    }
    const file =
      pathname === "/otp"
        ? "otp.html"
        : pathname === "/home"
          ? "home.html"
          : pathname === "/contract"
            ? "contract-form.html"
            : pathname === "/fines"
              ? "fines.html"
              : pathname === "/salik-trips"
                ? "salik-trips.html"
                : "login.html";
    const html = readFileSync(path.join(pagesDir, file), "utf8");
    res.writeHead(200, { "content-type": "text/html" });
    if(mode==="session-expired"&&pathname==="/home"){
      mode="normal";res.end('<div data-testid="session-expired">expired</div>');return;
    }
    res.end(mode === "ui-changed" ? "<html><body>changed</body></html>" : html);
  });

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      const baseUrl = `http://127.0.0.1:${port}`;
      enableTestPortalBaseUrl(baseUrl);
      resolve({
        baseUrl,
        setMode(m: FakePortalMode) {
          mode = m;
        },
        setSalikRows(rows) {
          salikRows = rows;
        },
        close: () =>
          new Promise((done, err) => {
            server.close((e) => (e ? err(e) : done()));
          }),
      });
    });
  });
}
