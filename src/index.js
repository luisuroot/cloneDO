require("dotenv").config();
const express = require("express");
const cors = require("cors");
const { z } = require("zod");

const app = express();
app.use(cors());
app.use(express.json({ limit: "5mb" }));

const PORT = process.env.PORT || 3000;
const AGENT_ID = process.env.AGENT_ID || "agent-devsecops-eq11";

// Esquema de validación del contrato de petición (Sección 7.1)
const verifyRunRequestSchema = z.object({
  job_id: z.string().min(1, "job_id es obligatorio"),
  iteration: z.number().int().min(1, "iteration debe ser un entero >= 1"),
  action: z.string().min(1, "action es obligatorio"),
  context: z.object({
    user_prompt: z.string().min(1, "context.user_prompt es obligatorio"),
    requirements: z.record(z.any()).optional().default({}),
    architecture: z
      .object({
        branch_flags: z
          .object({
            frontend: z.boolean().optional(),
            ui_css: z.boolean().optional(),
            backend: z.boolean().optional(),
            database: z.boolean().optional()
          })
          .passthrough()
          .optional()
          .default({})
      })
      .passthrough()
      .optional()
      .default({ branch_flags: {} })
  }).passthrough(),
  current_files: z.record(z.string()).refine(
    (files) => !Array.isArray(files),
    { message: "current_files debe ser un objeto clave-valor" }
  ),
  feedback_from_debugger: z
    .object({
      target_agent: z.string().optional(),
      root_cause: z.string().optional(),
      fix_instructions: z.string().optional()
    })
    .passthrough()
    .nullable()
    .optional()
    .default(null)
});

// 1. Healthcheck obligatorio
app.get("/health", (req, res) => {
  return res.status(200).json({
    status: "online",
    agent_id: AGENT_ID,
    endpoint: "/api/v1/devsecops/verify-run"
  });
});

// 2. Endpoint principal de la Estación 11 (Hito 1 con mock/stub)
app.post("/api/v1/devsecops/verify-run", (req, res) => {
  const startTime = Date.now();

  const parsed = verifyRunRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(422).json({
      error: "UNPROCESSABLE_ENTITY",
      message: "El payload no cumple con el contrato JSON de la estación.",
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message
      }))
    });
  }

  const data = parsed.data;
  const branchFlags = data.context?.architecture?.branch_flags || {};
  const hasKnownFlags = Object.keys(branchFlags).length > 0;
  const hasActiveExecutableBranch =
    Boolean(branchFlags.frontend) ||
    Boolean(branchFlags.ui_css) ||
    Boolean(branchFlags.backend) ||
    Boolean(branchFlags.database);

  const executionTimeMs = Date.now() - startTime;

  // Si branch_flags está definido y todas las ramas ejecutables están en false -> liberación tipada
  if (hasKnownFlags && !hasActiveExecutableBranch) {
    return res.status(200).json({
      job_id: data.job_id,
      agent_id: AGENT_ID,
      iteration: data.iteration,
      status: "SKIPPED_RELEASED",
      branch_release: {
        released: true,
        reason: "Ninguna rama ejecutable activa en branch_flags; liberación tipada sin trabajo simulado."
      },
      sandbox_url: null,
      metrics: {
        llm_provider: "none",
        model_used: "mock-release-v1",
        tokens_consumed: 0,
        execution_time_ms: executionTimeMs
      },
      generated_files: {},
      audit_report: {
        verdict: "SKIPPED_RELEASED",
        sandbox_url: null,
        issues: [],
        logs: [
          "Ramas desactivadas en branch_flags: rama liberada sin simulación."
        ]
      }
    });
  }

  // Respuesta MOCK estándar para el Hito 1 (RUNNING con URL interna de prueba)
  const shortJobId = data.job_id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8) || "job00001";
  const sandboxUrl = `http://sandbox-eq11-${shortJobId}.internal:8000`;
  const receivedFileNames = Object.keys(data.current_files);

  return res.status(200).json({
    job_id: data.job_id,
    agent_id: AGENT_ID,
    iteration: data.iteration,
    status: "RUNNING",
    sandbox_url: sandboxUrl,
    metrics: {
      llm_provider: "none",
      model_used: "mock-baseline-v1",
      tokens_consumed: 0,
      execution_time_ms: executionTimeMs
    },
    generated_files: {
      "devsecops/baseline_report.json": JSON.stringify(
        {
          mode: "hito-1-mock",
          evaluated_files: receivedFileNames,
          baseline_checks: ["secrets_scan", "env_isolation", "sandbox_boot_check"],
          feedback_received: Boolean(data.feedback_from_debugger)
        },
        null,
        2
      ),
      "devsecops/sandbox.log": `[MOCK] Entorno aislado preparado para job_id=${data.job_id} en ${sandboxUrl}`
    },
    audit_report: {
      verdict: "RUNNING",
      sandbox_url: sandboxUrl,
      issues: [],
      logs: [
        "[HITO 1 MOCK] Petición validada bajo contrato JSON.",
        "[HITO 1 MOCK] Baseline de seguridad simulado superado.",
        `[HITO 1 MOCK] Entorno aislado listo para QA dinámico en ${sandboxUrl}.`
      ]
    }
  });
});

// Si llega un JSON mal formado en el body -> HTTP 422
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return res.status(422).json({
      error: "UNPROCESSABLE_ENTITY",
      message: "JSON mal formado en el cuerpo de la petición."
    });
  }
  return next(err);
});

app.listen(PORT, () => {
  console.log(`${AGENT_ID} escuchando en http://localhost:${PORT}`);
});