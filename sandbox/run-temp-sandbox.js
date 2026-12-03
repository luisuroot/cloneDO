const fs = require("fs");
const path = require("path");
const os = require("os");
const http = require("http");
const { spawn } = require("child_process");

function checkHttp(url, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();

    const attempt = () => {
      http
        .get(url, (res) => {
          let raw = "";
          res.on("data", (chunk) => (raw += chunk));
          res.on("end", () => {
            resolve({
              statusCode: res.statusCode,
              body: raw
            });
          });
        })
        .on("error", (err) => {
          if (Date.now() - start >= timeoutMs) {
            reject(err);
          } else {
            setTimeout(attempt, 200);
          }
        });
    };

    attempt();
  });
}

async function runIsolatedSandbox() {
  const sandboxId = `eq11-sandbox-${Date.now()}`;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), `${sandboxId}-`));
  const sandboxPort = 4100 + Math.floor(Math.random() * 500);
  const appFile = path.join(tempDir, "server.js");

  const sampleServerCode = `
    const http = require("http");
    const port = process.env.SANDBOX_PORT || 4100;
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        sandbox: "isolated-temp-dir",
        status: "running",
        pid: process.pid,
        url: req.url
      }));
    });
    server.listen(port, "127.0.0.1", () => {
      console.log("SANDBOX_READY:" + port);
    });
  `;

  fs.writeFileSync(appFile, sampleServerCode, "utf8");

  // Entorno aislado y limpio (sin arrastrar secretos del sistema)
  const isolatedEnv = {
    PATH: process.env.PATH,
    NODE_ENV: "test",
    SANDBOX_PORT: String(sandboxPort)
  };

  console.log("[1/4] Directorio temporal creado:", tempDir);
  console.log("[2/4] Iniciando proceso aislado en puerto:", sandboxPort);

  const child = spawn(process.execPath, [appFile], {
    cwd: tempDir,
    env: isolatedEnv,
    stdio: ["ignore", "pipe", "pipe"]
  });

  child.stdout.on("data", (data) => {
    console.log("[SANDBOX STDOUT]", data.toString().trim());
  });

  child.stderr.on("data", (data) => {
    console.error("[SANDBOX STDERR]", data.toString().trim());
  });

  const waitForExit = new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      return resolve();
    }
    child.once("exit", () => resolve());
    setTimeout(resolve, 1500);
  });

  const removeDirWithRetry = async (dirPath, retries = 5, delayMs = 250) => {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        fs.rmSync(dirPath, { recursive: true, force: true });
        return;
      } catch (err) {
        if ((err.code === "EPERM" || err.code === "EBUSY") && attempt < retries) {
          await new Promise((r) => setTimeout(r, delayMs * attempt));
        } else {
          throw err;
        }
      }
    }
  };

  try {
    const sandboxUrl = `http://127.0.0.1:${sandboxPort}/health-check`;
    const response = await checkHttp(sandboxUrl);
    console.log("[3/4] Respuesta del entorno aislado:", response.statusCode, response.body);
  } finally {
    console.log("[4/4] Deteniendo proceso aislado y limpiando directorio temporal...");
    if (!child.killed && child.exitCode === null) {
      child.kill();
    }
    await waitForExit;
    await removeDirWithRetry(tempDir);
    console.log("Limpieza completada.");
  }
}

runIsolatedSandbox().catch((err) => {
  console.error("Error en prueba de sandbox:", err);
  process.exit(1);
});