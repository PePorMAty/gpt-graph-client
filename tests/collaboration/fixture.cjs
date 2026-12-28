const { createRequire } = require("node:module");
const { readFileSync } = require("node:fs");
const https = require("node:https");
const load = createRequire(
  require("node:path").resolve(__dirname, "../../../rag-server/package.json"),
);
const express = load("express");
const { Pool } = load("pg");
const { migrate } = load("./db/migrate");
const { createPilotAuth } = load("./routes/auth/auth");
const { createAuthStore } = load("./routes/auth/store");
const { hashPassword } = load("./routes/auth/security");
const { createPgStore } = load("./routes/graph-files/store/pg");
const { createGraphLive } = load("./routes/graph-files/live");
const { PILOT_WORKSPACE } = load("./db/graphScopes");
const graphRoutes = load("./routes/graph-files/graph-files");
process.env.GRAPH_LIVE_SYNC = "1";
if (!/^qa_[a-f0-9]+$/.test(process.env.QA_DB || ""))
  throw Error("Expected temporary database");
const pool = new Pool({ host: "127.0.0.1", database: process.env.QA_DB });
const config = {
  origin: "https://localhost:4396",
  secret: require("node:crypto").randomUUID(),
};
const graphId = "test-live-operations.json";
const product = "test-product";
const transformation = "test-transformation";
(async () => {
  await migrate(pool);
  const password = await hashPassword("test-password-local-only");
  const { rows } = await pool.query(
    "INSERT INTO app.users (name, email, password_hash) VALUES ('Владелец','owner@example.test',$1),('Редактор','editor@example.test',$1),('Наблюдатель','viewer@example.test',$1) RETURNING id,email",
    [password],
  );
  const user = (name) =>
    rows.find((row) => row.email === name + "@example.test").id;
  await createPgStore({ pool, workspaceId: PILOT_WORKSPACE }).createGraph(
    graphId,
    {
      meta: { name: "Граф для проверки" },
      graph: {
        nodes: [
          {
            id: product,
            type: "product",
            position: { x: 120, y: 80 },
            data: { label: "Продукт А", description: "Исходное описание" },
          },
          {
            id: transformation,
            type: "product",
            position: { x: 340, y: 340 },
            data: { label: "Продукт Б", description: "" },
          },
        ],
        edges: [
          {
            id: "existing-edge",
            source: product,
            target: transformation,
            type: "straight",
          },
        ],
      },
      state: { leaf_nodes: [product, transformation], has_more: false },
    },
    { actor: user("owner") },
  );
  for (const role of ["editor", "viewer"]) {
    await pool.query(
      "INSERT INTO app.graph_access (graph_id,user_id,role) VALUES ($1,$2,$3)",
      [graphId, user(role), role],
    );
  }
  await createAuthStore(pool).setGraphLiveSync(graphId, user("owner"), true);
  const app = express();
  const auth = createPilotAuth({ config, pool });
  const live = createGraphLive({ config, pool });
  app.use(express.json({ limit: "10mb" }));
  app.use("/api/auth", auth.router);
  app.use("/api/graph-files", auth.guardLibrary);
  app.use("/api/graph-files/:id", auth.guardGraph);
  app.use(
    "/api/graph-files",
    live.router,
    graphRoutes,
    load("./routes/graph-files/material-balances"),
    load("./routes/graph-files/history"),
  );
  app.locals.readChatParticipants = (req, id) =>
    auth.chatParticipants(req, id, live.connectedUserIds(id));
  app.post("/api/graphs/gpt/transformation-between", load("./routes/step/liveGate")(auth), (_req, res) =>
    setTimeout(
      () =>
        res.json({
          Цепочка: [
            {
              "Тип узла": "Преобразование",
              "Название технологии": "Тестовое преобразование",
              "Описание преобразования": "Частный результат до подтверждения",
              Входы: [{ PID: product }],
              Выходы: [{ PID: transformation }],
            },
          ],
        }),
      1800,
    ),
  );
  app.locals.refreshGraphLive = live.refreshRoom;
  app.use("/api", (_req, res) =>
    res.status(404).json({ error: "Fixture route not needed" }),
  );
  app.use((_req, res, next) => {
    res.set(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; worker-src 'self' blob:",
    );
    next();
  });
  const dir = process.env.QA_DIST;
  app.use(express.static(dir));
  app.use((_req, res) => res.sendFile(dir + "/index.html"));
  const server = https.createServer(
    {
      key: readFileSync(process.env.QA_TLS + "/key.pem"),
      cert: readFileSync(process.env.QA_TLS + "/cert.pem"),
    },
    app,
  );
  live.attach(server);
  server.listen(4396, "127.0.0.1", () => console.log(config.origin));
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
